import assert from "node:assert/strict";
import { test } from "node:test";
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

function fixture() {
  const client = new QueryClient();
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
    queryFn: ({ client: queryClient, signal }) =>
      runQueryEffect(
        fetchInstanceInfo(transport, id, queryClient, signal),
        signal,
      ),
  });
  return { client, options, conditionalRequests };
}

test("an invalidated optimistic profile is replaced by server state", async () => {
  const { client, options, conditionalRequests } = fixture();
  try {
    client.setQueryData<InstanceInfoQueryData>(queryKey, {
      ...cached,
      profile: {
        ...cached.profile,
        settings: { plugin: { messages: ["rejected"] } },
      },
    });
    await client.invalidateQueries({ queryKey, refetchType: "none" });
    const result = await client.fetchQuery(options);
    assert.deepEqual(result.profile.settings["plugin"]?.["messages"], [
      "stored",
    ]);
    assert.deepEqual(conditionalRequests, [false]);
  } finally {
    client.clear();
  }
});

test("unchanged polling preserves cached data with a conditional request", async () => {
  const { client, options, conditionalRequests } = fixture();
  try {
    client.setQueryData(queryKey, cached);
    assert.equal(await client.fetchQuery(options), cached);
    assert.deepEqual(conditionalRequests, [true]);
  } finally {
    client.clear();
  }
});

test("an uncached instance fetch loads its profile", async () => {
  const { client, options, conditionalRequests } = fixture();
  try {
    const result = await client.fetchQuery(options);
    assert.equal(result.id, id);
    assert.deepEqual(result.profile.settings, cached.profile.settings);
    assert.deepEqual(conditionalRequests, [false]);
  } finally {
    client.clear();
  }
});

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

test("without a transport the query loads the demo project for the route id", async () => {
  const client = new QueryClient();
  try {
    const result = await client.fetchQuery(
      instanceInfoQueryOptions(null, "demo-id"),
    );
    assert.equal(result.id, "demo-id");
    assert.ok(result.profile.accounts.length > 0);
    assert.ok(result.profile.proxies.length > 0);
  } finally {
    client.clear();
  }
});

test("with a transport the query loads server state under the shared key", async () => {
  const { client, conditionalRequests } = fixture();
  const transport = createRouterTransport((router) => {
    router.service(InstanceService, {
      getInstanceInfo: () => ({ result: { case: "info", value: info } }),
    });
  });
  try {
    const options = instanceInfoQueryOptions(transport, id);
    assert.deepEqual(options.queryKey, queryKey);
    const result = await client.fetchQuery(options);
    assert.equal(result.friendlyName, "Settings QA");
    assert.deepEqual(conditionalRequests, []);
  } finally {
    client.clear();
  }
});
