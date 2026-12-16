import { failTestPromise } from "@/tests/run-test-promise";
import assert from "node:assert/strict";
import { mock, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport, type Transport } from "@connectrpc/connect";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { Effect, Layer, Stream } from "effect";
import { AtomRegistry } from "effect/reactivity";
import {
  BotDesiredState,
  BotService,
  type RestartBotsRequest,
  type SetBotsDesiredStateRequest,
} from "@/generated/soulfire/bot_pb";
import {
  type DeactivateScriptRequest,
  ScriptService,
} from "@/generated/soulfire/script_pb";
import type { PaletteCommand, PaletteOperation } from "./command-palette";
import {
  InstanceConfigSchema,
  InstanceInfoSchema,
} from "@/generated/soulfire/instance_pb";
import { convertFromInstanceProto } from "./types";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { deferred } from "@/tests/deferred";

// i18n.ts and posthog.ts need Vite build-time globals. This matches the mocks
// in web-rpc.test.ts, because bun keeps module mocks for the whole process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));
void mock.module("@/lib/posthog.ts", () => ({
  analyticsConsent: { resetIdentity: () => undefined },
  captureEvent: () => undefined,
  reportBotStart: () => undefined,
  isPostHogConfigured: false,
}));

const { appRuntime, ServerTransport } = await import("./atom-runtime.ts");
const {
  isPaletteOperationAvailable,
  needsPaletteConfirmation,
  refreshActiveQueries,
  paletteOperationAtom,
  paletteOperationPendingAtom,
  runPaletteOperation: runOperation,
} = await import("./command-palette-operations.ts");

const serverTransport = (transport: Transport) =>
  Layer.succeed(ServerTransport, { current: Effect.succeed(transport) });

const runPaletteOperation = (
  transport: Transport,
  operation: PaletteOperation,
) =>
  runOperation(operation).pipe(
    Effect.provideService(ServerTransport, {
      current: Effect.succeed(transport),
    }),
  );

test("selected operations must still be permitted and retain all of their original targets", () => {
  const command: PaletteCommand = {
    id: "stop-bots:farm",
    label: "Stop bots",
    icon: "square",
    group: "actions",
    projectId: "farm",
    operation: {
      kind: "bot",
      action: "stop",
      instanceId: "farm",
      botIds: ["a", "b"],
    },
  };
  const project = {
    ...create(InstanceInfoSchema),
    id: "farm",
    profile: convertFromInstanceProto(
      create(InstanceConfigSchema, {
        accounts: [{ profileId: "a" }, { profileId: "b" }, { profileId: "c" }],
      }),
    ),
  };
  assert.equal(isPaletteOperationAvailable(command, [command], project), true);
  assert.equal(isPaletteOperationAvailable(command, [], project), false);
  assert.equal(
    isPaletteOperationAvailable(command, [command], undefined),
    false,
  );
  assert.equal(
    isPaletteOperationAvailable(command, [command], {
      ...project,
      id: "other",
    }),
    false,
  );
  assert.equal(
    isPaletteOperationAvailable(
      command,
      [
        {
          ...command,
          operation: {
            ...command.operation,
            kind: "bot",
            action: "stop",
            instanceId: "farm",
            botIds: ["b"],
          },
        },
      ],
      project,
    ),
    false,
  );
  assert.equal(
    isPaletteOperationAvailable(
      command,
      [
        {
          ...command,
          operation: {
            kind: "bot",
            action: "stop",
            instanceId: "farm",
            botIds: ["a", "b", "c"],
          },
        },
      ],
      project,
    ),
    true,
  );
  assert.equal(
    isPaletteOperationAvailable(command, [command], {
      ...project,
      profile: {
        ...project.profile,
        accounts: project.profile.accounts.filter(
          (account) => account.profileId !== "a",
        ),
      },
    }),
    false,
  );
  assert.equal(
    isPaletteOperationAvailable(
      command,
      [
        {
          ...command,
          operation: {
            kind: "bot",
            action: "start",
            instanceId: "farm",
            botIds: ["a", "b"],
          },
        },
      ],
      project,
    ),
    false,
  );
});

function recordingTransport() {
  const desired: SetBotsDesiredStateRequest[] = [];
  const restarts: RestartBotsRequest[] = [];
  const deactivations: DeactivateScriptRequest[] = [];
  const activations: string[] = [];
  const transport = createRouterTransport((router) => {
    router.service(BotService, {
      setBotsDesiredState: (request) => {
        desired.push(request);
        return {
          bots: request.botIds.map((profileId) => ({
            profileId,
            desiredState: request.desiredState,
          })),
        };
      },
      restartBots: (request) => {
        restarts.push(request);
        return { bots: request.botIds.map((profileId) => ({ profileId })) };
      },
    });
    router.service(ScriptService, {
      deactivateScript: (request) => {
        deactivations.push(request);
        return {};
      },
      activateScript: (request) =>
        Stream.make({
          event: {
            case: "scriptStarted" as const,
            value: { scriptId: request.scriptId },
          },
        }).pipe(
          Stream.onStart(
            Effect.sync(() => {
              activations.push(`${request.instanceId}/${request.scriptId}`);
            }),
          ),
          Stream.toAsyncIterable,
        ),
    });
  });
  return { transport, desired, restarts, deactivations, activations };
}

effectTest(
  "bot operations send explicit project and bot IDs with the requested state",
  () =>
    Effect.gen(function* () {
      const rpc = recordingTransport();
      const started = yield* runPaletteOperation(rpc.transport, {
        kind: "bot",
        instanceId: "farm",
        botIds: ["a", "b", "a"],
        action: "start",
      });
      assert.equal(started, 2);
      yield* runPaletteOperation(rpc.transport, {
        kind: "bot",
        instanceId: "farm",
        botIds: ["c"],
        action: "stop",
      });
      yield* runPaletteOperation(rpc.transport, {
        kind: "bot",
        instanceId: "farm",
        botIds: ["d"],
        action: "restart",
      });
      assert.deepEqual(
        rpc.desired.map(({ instanceId, botIds, desiredState }) => ({
          instanceId,
          botIds,
          desiredState,
        })),
        [
          {
            instanceId: "farm",
            botIds: ["a", "b"],
            desiredState: BotDesiredState.RUNNING,
          },
          {
            instanceId: "farm",
            botIds: ["c"],
            desiredState: BotDesiredState.STOPPED,
          },
        ],
      );
      assert.deepEqual(
        rpc.restarts.map(({ instanceId, botIds }) => ({ instanceId, botIds })),
        [{ instanceId: "farm", botIds: ["d"] }],
      );
    }),
);

effectTest("an empty bot target list is rejected before any request", () =>
  Effect.gen(function* () {
    const rpc = recordingTransport();
    for (const botIds of [[], [""]]) {
      const error = yield* Effect.flip(
        runPaletteOperation(rpc.transport, {
          kind: "bot",
          instanceId: "farm",
          botIds,
          action: "stop",
        }),
      );
      assert.match(String(error), /no target bots/u);
    }
    const error = yield* Effect.flip(
      runPaletteOperation(rpc.transport, {
        kind: "bot",
        instanceId: "",
        botIds: ["a"],
        action: "stop",
      }),
    );
    assert.match(String(error), /no project/u);
    assert.equal(rpc.desired.length, 0);
  }),
);

effectTest(
  "script activation waits for the server acknowledgment and deactivation targets one script",
  () =>
    Effect.gen(function* () {
      const rpc = recordingTransport();
      yield* runPaletteOperation(rpc.transport, {
        kind: "script",
        instanceId: "farm",
        scriptId: "reconnect",
        action: "activate",
      });
      yield* runPaletteOperation(rpc.transport, {
        kind: "script",
        instanceId: "farm",
        scriptId: "reconnect",
        action: "deactivate",
      });
      assert.deepEqual(rpc.activations, ["farm/reconnect"]);
      assert.deepEqual(
        rpc.deactivations.map(({ instanceId, scriptId }) => ({
          instanceId,
          scriptId,
        })),
        [{ instanceId: "farm", scriptId: "reconnect" }],
      );
    }),
);

test("only bulk bot commands need confirmation", () => {
  const stop: PaletteOperation = {
    kind: "bot",
    instanceId: "farm",
    botIds: ["a"],
    action: "stop",
  };
  assert.equal(
    needsPaletteConfirmation({ id: "stop-bot:farm:a", operation: stop }),
    false,
  );
  assert.equal(
    needsPaletteConfirmation({ id: "stop-bots:farm", operation: stop }),
    true,
  );
  assert.equal(
    needsPaletteConfirmation({
      id: "retry-bots:farm",
      operation: { ...stop, botIds: ["a", "b"], action: "restart" },
    }),
    true,
  );
  assert.equal(
    needsPaletteConfirmation({
      id: "deactivate-script:farm:s",
      operation: {
        kind: "script",
        instanceId: "farm",
        scriptId: "s",
        action: "deactivate",
      },
    }),
    false,
  );
});

effectTest(
  "palette operations report pending work and refresh affected queries when done",
  () =>
    Effect.gen(function* () {
      const released = deferred();
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          setBotsDesiredState: (request) =>
            runTestPromise(
              released.await.pipe(
                Effect.as({
                  bots: request.botIds.map((profileId) => ({ profileId })),
                }),
              ),
            ),
        });
      });
      const registry = AtomRegistry.make({
        initialValues: [[appRuntime.layer, serverTransport(transport)]],
      });
      const queryClient = new QueryClient();
      const operation: PaletteOperation = {
        kind: "bot",
        instanceId: "farm",
        botIds: ["a", "b"],
        action: "stop",
      };
      for (const key of [
        ["bot-status", "farm"],
        ["instance-info", "farm"],
        ["instance-list"],
        ["bot-status", "other"],
      ])
        queryClient.setQueryData(key, {});
      registry.mount(paletteOperationAtom);
      registry.set(paletteOperationAtom, { queryClient, operation });
      assert.equal(registry.get(paletteOperationPendingAtom(operation)), true);
      assert.equal(
        registry.get(
          paletteOperationPendingAtom({ ...operation, instanceId: "x" }),
        ),
        false,
      );
      released.resolve();
      const exit = yield* Effect.exit(
        AtomRegistry.getResult(registry, paletteOperationAtom, {
          suspendOnWaiting: true,
        }),
      );
      assert.equal(exit._tag === "Success" ? exit.value : undefined, 2);
      assert.equal(registry.get(paletteOperationPendingAtom(operation)), false);
      const invalidated = (key: string[]) =>
        queryClient.getQueryState(key)?.isInvalidated;
      assert.equal(invalidated(["bot-status", "farm"]), true);
      assert.equal(invalidated(["instance-info", "farm"]), true);
      assert.equal(invalidated(["instance-list"]), true);
      assert.equal(invalidated(["bot-status", "other"]), false);
    }),
);

effectTest(
  "refresh reports the refetch error even when cached data is still available",
  () =>
    Effect.gen(function* () {
      const client = new QueryClient();
      const queryKey = ["palette-refresh"];
      client.setQueryData(queryKey, "cached");
      const failure = new Error("Refresh failed");
      let fail = true;
      const observer = new QueryObserver(client, {
        queryKey,
        retry: false,
        staleTime: Infinity,
        queryFn: () =>
          fail ? failTestPromise(failure) : Promise.resolve("updated"),
      });
      const unsubscribe = observer.subscribe(() => {});
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          unsubscribe();
          client.clear();
        }),
      );
      const result = yield* Effect.flip(refreshActiveQueries(client));
      assert.equal(result.cause, failure);
      assert.equal(client.getQueryData(queryKey), "cached");
      fail = false;
      yield* refreshActiveQueries(client);
      assert.equal(client.getQueryData(queryKey), "updated");
    }),
);
