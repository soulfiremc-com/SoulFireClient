/// <reference types="bun" />
import { failTestPromise } from "@/tests/run-test-promise";
import { expect } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Context, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { InstanceService } from "../../src/generated/soulfire/instance_pb";
import {
  MetricsService,
  MetricsSnapshotSchema,
  type GetInstanceMetricsRequest,
} from "../../src/generated/soulfire/metrics_pb";
import { effectTest } from "@/tests/effect-test";
import { MetricsSource, makeMetricsSource } from "./metrics-source";

const fixture = Effect.fn(function* (code?: Code) {
  const requests: GetInstanceMetricsRequest[] = [];
  let infoRequests = 0;
  const transport = createRouterTransport((router) => {
    router.service(MetricsService, {
      getInstanceMetrics: (request) => {
        requests.push(request);
        if (code !== undefined)
          return failTestPromise(
            new ConnectError("test service failure", code),
          );
        return {
          snapshots: [
            create(MetricsSnapshotSchema, {
              timestamp: {
                seconds: BigInt(requests.length),
                nanos: 123_456_789,
              },
              botsOnline: requests.length,
            }),
          ],
          distributions: {
            botPositions: Array.from({ length: 150 }, () => ({
              x: 1,
              z: 2,
              dimension: "minecraft:overworld",
            })),
          },
        };
      },
    });
    router.service(InstanceService, {
      getInstanceInfo: () => {
        infoRequests++;
        return {
          result: { case: "info", value: { friendlyName: "Instance" } },
        };
      },
    });
  });
  const context = yield* Layer.build(makeMetricsSource(() => transport));
  const source = Context.get(context, MetricsSource);
  const feed = yield* source.open({
    address: "http://unused",
    token: "unused",
    instanceId: "instance",
  });
  return {
    read: feed.read,
    requests,
    infoRequests: () => infoRequests,
  };
});

effectTest(
  "polling uses exact RPC timestamps, merges history, and bounds positions",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      const first = yield* f.read;
      const second = yield* f.read;
      expect(f.requests[0]).toBeDefined();
      expect(f.requests[0]?.since).toBeUndefined();
      expect(f.requests[1]?.since?.seconds).toBe(1n);
      expect(f.requests[1]?.since?.nanos).toBe(123_456_789);
      expect(second.snapshots.map((sample) => sample.botsOnline)).toEqual([
        1, 2,
      ]);
      expect(first.distributions.botPositions).toHaveLength(100);
      expect(f.infoRequests()).toBe(1);
    }),
  { testServices: true },
);

effectTest(
  "permission and authentication errors do not retry; transient RPC errors can recover",
  () =>
    Effect.gen(function* () {
      for (const [code, retryable] of [
        [Code.PermissionDenied, false],
        [Code.Unauthenticated, false],
        [Code.Unavailable, true],
      ] as const) {
        const f = yield* fixture(code);
        const error = yield* Effect.flip(f.read);
        expect(error).toMatchObject({ retryable });
        expect(f.requests).toHaveLength(1);
      }
    }),
  { testServices: true },
);

effectTest(
  "project info refreshes after it is ten seconds old",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      yield* f.read;
      yield* TestClock.adjust(9999);
      yield* f.read;
      expect(f.infoRequests()).toBe(1);
      yield* TestClock.adjust(1);
      yield* f.read;
      expect(f.infoRequests()).toBe(2);
      expect(f.requests).toHaveLength(3);
    }),
  { testServices: true },
);
