import { externalCall } from "@/lib/external-call";
import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { CancelledError, QueryClient } from "@tanstack/react-query";
import { Fiber, Effect, Schema } from "effect";
import { BotService } from "@/generated/soulfire/bot_pb";
import { MinecraftAccountProto_AccountTypeProto } from "@/generated/soulfire/common_pb";
import {
  InstanceInfoSchema,
  type InstanceListResponse,
  InstanceListResponseSchema,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import {
  convertFromInstanceProto,
  type InstanceInfoQueryData,
  type ProfileAccount,
  toSettingsNamespace,
} from "@/lib/types.ts";
import {
  DemoReadOnlyError,
  removeBotConfigEntry,
  removeInstanceAccountsBatch,
  setInstanceFriendlyName,
  updateBotConfigEntry,
} from "./instance-mutations.ts";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { deferred } from "@/tests/deferred";

const instanceId = "instance";
const infoKey = ["instance-info", instanceId];
const listKey = ["instance-list"];
const botId = "bot";

function account(profileId: string): ProfileAccount {
  return {
    type: MinecraftAccountProto_AccountTypeProto.OFFLINE,
    profileId,
    lastKnownName: profileId,
    accountData: { case: undefined },
    config: [],
    persistentMetadata: [],
  };
}

function cachedInfo(friendlyName = "Before"): InstanceInfoQueryData {
  return {
    ...create(InstanceInfoSchema, { friendlyName, icon: "pickaxe" }),
    id: instanceId,
    profile: {
      settings: {},
      accounts: [account(botId), account("other")],
      proxies: [],
    },
  };
}

/** A query client for one test, cleared when the test ends. */
const queryClient = Effect.acquireRelease(
  Effect.sync(() => new QueryClient()),
  (client) =>
    Effect.sync(() => {
      client.clear();
    }),
);

function instanceTransport(onUpdate: () => void) {
  return createRouterTransport((router) => {
    router.service(InstanceService, {
      updateInstanceMeta() {
        onUpdate();
        return {};
      },
      removeInstanceAccountsBatch() {
        onUpdate();
        return {};
      },
    });
    router.service(BotService, {
      updateBotConfigEntry() {
        onUpdate();
        return {};
      },
      deleteBotConfigEntry() {
        onUpdate();
        return {};
      },
    });
  });
}

effectTest(
  "a poll that started before the write cannot replace the optimistic edit",
  () =>
    Effect.gen(function* () {
      const client = yield* queryClient;
      client.setQueryData(infoKey, cachedInfo());
      const pollGate = deferred();
      // The poll read the server before the write, so it returns the old name.
      const poll = yield* externalCall(() =>
        client.fetchQuery({
          queryKey: infoKey,
          queryFn: () =>
            runTestPromise(
              pollGate.await.pipe(Effect.as(cachedInfo("Before"))),
            ),
        }),
      ).pipe(
        Effect.catchIf(
          (error) => error.cause instanceof CancelledError,
          () => Effect.void,
        ),
        Effect.forkChild({ startImmediately: true }),
      );

      yield* setInstanceFriendlyName(
        "After",
        { id: instanceId },
        instanceTransport(() => {}),
        client,
        infoKey,
        listKey,
      );
      pollGate.resolve();
      yield* Fiber.join(poll);

      assert.equal(
        client.getQueryData<InstanceInfoQueryData>(infoKey)?.friendlyName,
        "After",
      );
    }),
);

effectTest("renaming updates the project in the cached project list", () =>
  Effect.gen(function* () {
    const client = yield* queryClient;
    client.setQueryData(infoKey, cachedInfo());
    client.setQueryData(
      listKey,
      create(InstanceListResponseSchema, {
        instances: [
          { id: instanceId, friendlyName: "Before" },
          { id: "other", friendlyName: "Other" },
        ],
      }),
    );
    let calls = 0;
    yield* setInstanceFriendlyName(
      "After",
      { id: instanceId },
      instanceTransport(() => {
        calls++;
      }),
      client,
      infoKey,
      listKey,
    );
    assert.equal(calls, 1);
    assert.deepEqual(
      client
        .getQueryData<InstanceListResponse>(listKey)
        ?.instances.map((item) => item.friendlyName),
      ["After", "Other"],
    );
  }),
);

effectTest(
  "a rejected write rethrows the server error and marks the cache invalid",
  () =>
    Effect.gen(function* () {
      const client = yield* queryClient;
      client.setQueryData(infoKey, cachedInfo());
      const transport = createRouterTransport((router) => {
        router.service(InstanceService, {
          removeInstanceAccountsBatch() {
            return runTestPromise(
              Effect.fail(
                new ConnectError("Not allowed", Code.PermissionDenied),
              ),
            );
          },
        });
      });
      const error = yield* Effect.flip(
        removeInstanceAccountsBatch(
          [botId],
          { id: instanceId },
          transport,
          client,
          infoKey,
        ),
      );
      assert.ok(
        error instanceof ConnectError && error.code === Code.PermissionDenied,
      );
      // The next fetch skips the conditional request and loads server state.
      assert.equal(client.getQueryState(infoKey)?.isInvalidated, true);
    }),
);

effectTest("a demo write throws and leaves the cache unchanged", () =>
  Effect.gen(function* () {
    const client = yield* queryClient;
    const before = cachedInfo();
    client.setQueryData(infoKey, before);
    const error = yield* Effect.flip(
      removeInstanceAccountsBatch(
        [botId],
        { id: instanceId },
        null,
        client,
        infoKey,
      ),
    );
    assert.ok(Schema.is(DemoReadOnlyError)(error));
    assert.equal(client.getQueryData(infoKey), before);
  }),
);

effectTest(
  "bot settings are added, replaced, and removed on the bot's account only",
  () =>
    Effect.gen(function* () {
      const client = yield* queryClient;
      client.setQueryData(infoKey, cachedInfo());
      const transport = instanceTransport(() => {});
      const botConfig = () =>
        convertFromInstanceProto({
          $typeName: "soulfire.v1.InstanceConfig",
          settings:
            client
              .getQueryData<InstanceInfoQueryData>(infoKey)
              ?.profile.accounts.find((a) => a.profileId === botId)?.config ??
            [],
          accounts: [],
          proxies: [],
          persistentMetadata: [],
        }).settings;
      const save = (key: string, value: number) =>
        updateBotConfigEntry(
          "bot",
          key,
          value,
          instanceId,
          botId,
          transport,
          client,
          infoKey,
        );
      const remove = (key: string) =>
        removeBotConfigEntry(
          "bot",
          key,
          instanceId,
          botId,
          transport,
          client,
          infoKey,
        );

      yield* save("join-delay", 1);
      yield* save("join-delay", 2);
      yield* save("max-bots", 5);
      assert.deepEqual(botConfig(), {
        bot: { "join-delay": 2, "max-bots": 5 },
      });

      yield* remove("join-delay");
      yield* remove("max-bots");
      assert.deepEqual(botConfig(), {});
      assert.deepEqual(
        client
          .getQueryData<InstanceInfoQueryData>(infoKey)
          ?.profile.accounts.find((a) => a.profileId === "other")?.config,
        [],
      );
    }),
);

effectTest("a bot setting joins an existing namespace", () =>
  Effect.gen(function* () {
    const client = yield* queryClient;
    const info = cachedInfo();
    info.profile.accounts[0] = {
      ...account(botId),
      config: [toSettingsNamespace("bot", { "join-delay": 1 })],
    };
    client.setQueryData(infoKey, info);
    yield* updateBotConfigEntry(
      "bot",
      "max-bots",
      5,
      instanceId,
      botId,
      instanceTransport(() => {}),
      client,
      infoKey,
    );
    const config =
      client.getQueryData<InstanceInfoQueryData>(infoKey)?.profile.accounts[0]
        ?.config;
    assert.deepEqual(
      config?.map((ns) => [ns.namespace, ns.entries.map((e) => e.key)]),
      [["bot", ["join-delay", "max-bots"]]],
    );
  }),
);
