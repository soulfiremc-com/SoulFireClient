import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { Effect, Exit, Fiber, Stream } from "effect";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
import { ProxyCheckResponseSchema } from "@/generated/soulfire/proxy-check_pb";
import { checkProxies } from "./proxy-check";
import { rpcStream } from "./rpc";
import { deferred, untilAborted } from "@/tests/deferred";

const failed = (address: string) =>
  create(ProxyCheckResponseSchema, {
    data: { case: "single", value: { valid: false, proxy: { address } } },
  });
const end = () =>
  create(ProxyCheckResponseSchema, { data: { case: "end", value: {} } });

effectTest(
  "consumes progress before removing failed proxies in one batch",
  () =>
    Effect.gen(function* () {
      const events: string[] = [];
      const responses = Stream.make(
        failed("host:1"),
        failed("host:2"),
        create(ProxyCheckResponseSchema, {
          data: { case: "single", value: { valid: true } },
        }),
      ).pipe(
        Stream.concat(
          Stream.fromEffectDrain(
            Effect.sync(() => {
              events.push("stream finished");
            }),
          ),
        ),
        Stream.concat(Stream.make(end())),
      );
      const result = yield* checkProxies(
        rpcStream("Test.Check", () => Stream.toAsyncIterable(responses)),
        (proxies) =>
          runTestPromise(
            Effect.sync(() => {
              events.push(`remove ${proxies.map((p) => p.address).join(",")}`);
            }),
          ),
        ({ success, failed: failedCount }) => {
          events.push(`progress ${success + failedCount}`);
        },
      );
      assert.deepEqual(result, { success: 1, failed: 2 });
      assert.deepEqual(events, [
        "progress 1",
        "progress 2",
        "progress 3",
        "stream finished",
        "remove host:1,host:2",
      ]);
    }),
);

const untilCancelled = (signal: AbortSignal) =>
  Stream.make(failed("host:1")).pipe(
    // The server keeps checking until the client cancels.
    Stream.concat(
      Stream.fromEffectDrain(Effect.promise(() => untilAborted(signal))),
    ),
    Stream.concat(Stream.make(end())),
    Stream.toAsyncIterable,
  );

effectTest("cancellation does not remove partially checked proxies", () =>
  Effect.gen(function* () {
    let removals = 0;
    const progressed = deferred();
    const fiber = yield* Effect.forkChild(
      checkProxies(
        rpcStream("Test.Check", (signal) => untilCancelled(signal)),
        () =>
          runTestPromise(
            Effect.sync(() => {
              removals++;
            }),
          ),
        () => {
          progressed.resolve();
        },
      ),
    );
    yield* progressed.await;
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    assert.equal(Exit.hasInterrupts(exit), true);
    assert.equal(removals, 0);
  }),
);

const incomplete = () => Stream.toAsyncIterable(Stream.make(failed("host:1")));
const complete = () =>
  Stream.toAsyncIterable(Stream.make(failed("host:1"), end()));

effectTest(
  "an incomplete stream or failed settings write cannot report success",
  () =>
    Effect.gen(function* () {
      const incompleteError = yield* Effect.flip(
        checkProxies(
          rpcStream("Test.Check", incomplete),
          () => runTestPromise(Effect.void),
          () => {},
        ),
      );
      assert.match(incompleteError.message, /completion message/u);
      const writeError = yield* Effect.flip(
        checkProxies(
          rpcStream("Test.Check", complete),
          () =>
            FixtureError.make({ message: "write failed" }).pipe(
              Effect.fail,
              runTestPromise,
            ),
          () => {},
        ),
      );
      assert.match(writeError.message, /write failed/u);
    }),
);
