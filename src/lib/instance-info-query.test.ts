import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { createRouterTransport } from "@connectrpc/connect";
import { QueryClient, queryOptions } from "@tanstack/react-query";
import { Effect } from "effect";
import {
  InstanceConfigSchema,
  InstanceInfoSchema,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import { InstancePermission } from "@/generated/soulfire/common_pb";
import {
  convertFromInstanceProto,
  type InstanceInfoQueryData,
  toSettingsNamespace,
} from "@/lib/types.ts";
import {
  fetchInstanceInfo,
  instanceInfoQueryOptions,
} from "./instance-info-query.ts";
import { runQueryEffect } from "@/lib/effect-query.ts";
import { effectTest } from "@/tests/effect-test.ts";

const id = "instance";
const queryKey = ["instance-info", id];
const stamp = create(TimestampSchema, { seconds: 1n });
const info = create(InstanceInfoSchema, {
  friendlyName: "Settings QA",
  lastModified: stamp,
  config: create(InstanceConfigSchema, {
    settings: [toSettingsNamespace("plugin", { messages: ["stored"] })],
  }),
});
const cached = { ...info, id, profile: convertFromInstanceProto(info.config) };

// Clears the cache when the test ends.
const queryClient = Effect.acquireRelease(
  Effect.sync(() => new QueryClient()),
  (client) =>
    Effect.sync(() => {
      client.clear();
    }),
);

const fixture = Effect.gen(function* () {
  const client = yield* queryClient;
  const conditionalRequests: boolean[] = [];
  const transport = createRouterTransport((router) => {
    router.service(InstanceService, {
      getInstanceInfo(request) {
        conditionalRequests.push(request.ifModifiedSince !== undefined);
        return request.ifModifiedSince
          ? { result: { case: "notModified", value: { lastModified: stamp } } }
          : { result: { case: "info", value: info } };
      },
    });
  });
  // oxlint-disable-next-line tanstack-query/exhaustive-deps -- Each fixture owns a separate cache and keeps its mock transport for that cache's lifetime.
  const options = queryOptions({
    queryKey,
    queryFn: ({ client: cache, signal }) =>
      runQueryEffect(fetchInstanceInfo(transport, id, cache, signal), signal),
  });
  return { client, options, conditionalRequests };
});

effectTest(
  "an invalidated optimistic profile is replaced by server state",
  () =>
    Effect.gen(function* () {
      const { client, options, conditionalRequests } = yield* fixture;
      client.setQueryData<InstanceInfoQueryData>(queryKey, {
        ...cached,
        profile: {
          ...cached.profile,
          settings: { plugin: { messages: ["rejected"] } },
        },
      });
      yield* Effect.promise(() =>
        client.invalidateQueries({ queryKey, refetchType: "none" }),
      );
      const result = yield* Effect.promise(() => client.fetchQuery(options));
      assert.deepEqual(result.profile.settings["plugin"]?.["messages"], [
        "stored",
      ]);
      assert.deepEqual(conditionalRequests, [false]);
    }),
);

effectTest(
  "unchanged polling preserves cached data with a conditional request",
  () =>
    Effect.gen(function* () {
      const { client, options, conditionalRequests } = yield* fixture;
      client.setQueryData(queryKey, cached);
      const result = yield* Effect.promise(() => client.fetchQuery(options));
      assert.equal(result, cached);
      assert.deepEqual(conditionalRequests, [true]);
    }),
);

effectTest("an uncached instance fetch loads its profile", () =>
  Effect.gen(function* () {
    const { client, options, conditionalRequests } = yield* fixture;
    const result = yield* Effect.promise(() => client.fetchQuery(options));
    assert.equal(result.id, id);
    assert.deepEqual(result.profile.settings, cached.profile.settings);
    assert.deepEqual(conditionalRequests, [false]);
  }),
);

effectTest(
  "conditional polling refreshes permissions and bot counts while preserving the profile",
  () => {
    const client = new QueryClient();
    const permission = InstancePermission.UPDATE_INSTANCE_META;
    let granted = false;
    let onlineBots = 1;
    const transport = createRouterTransport((router) => {
      router.service(InstanceService, {
        getInstanceInfo(request) {
          assert.deepEqual(request.ifModifiedSince, stamp);
          return {
            result: {
              case: "notModified",
              value: {
                lastModified: stamp,
                instancePermissions: [
                  { instancePermission: permission, granted },
                ],
                botSummary: { totalBots: 2, desiredBots: 2, onlineBots },
              },
            },
          };
        },
      });
    });
    client.setQueryData(queryKey, {
      ...cached,
      instancePermissions: [{ instancePermission: permission, granted: true }],
    });
    return Effect.gen(function* () {
      for (const expected of [false, true]) {
        granted = expected;
        const result = yield* fetchInstanceInfo(transport, id, client);
        assert.equal(result.instancePermissions[0]?.granted, expected);
        assert.equal(result.botSummary?.onlineBots, onlineBots);
        assert.equal(result.profile, cached.profile);
        assert.equal(result.config, cached.config);
        assert.deepEqual(result.lastModified, stamp);
        client.setQueryData(queryKey, result);
        onlineBots = 2;
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          client.clear();
        }),
      ),
    );
  },
);

effectTest(
  "without a transport the query loads the demo project for the route id",
  () =>
    Effect.gen(function* () {
      const client = yield* queryClient;
      const result = yield* Effect.promise(() =>
        client.fetchQuery(instanceInfoQueryOptions(null, "demo-id")),
      );
      assert.equal(result.id, "demo-id");
      assert.ok(result.profile.accounts.length > 0);
      assert.ok(result.profile.proxies.length > 0);
    }),
);

effectTest(
  "with a transport the query loads server state under the shared key",
  () =>
    Effect.gen(function* () {
      const { client, conditionalRequests } = yield* fixture;
      const transport = createRouterTransport((router) => {
        router.service(InstanceService, {
          getInstanceInfo: () => ({ result: { case: "info", value: info } }),
        });
      });
      const options = instanceInfoQueryOptions(transport, id);
      assert.deepEqual(options.queryKey, queryKey);
      const result = yield* Effect.promise(() => client.fetchQuery(options));
      assert.equal(result.friendlyName, "Settings QA");
      assert.deepEqual(conditionalRequests, []);
    }),
);
