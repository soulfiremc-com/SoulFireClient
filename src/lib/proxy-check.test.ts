import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { Effect, Exit, Fiber } from "effect";
import { effectTest } from "@/tests/effect-test";
import { ProxyCheckResponseSchema } from "@/generated/soulfire/proxy-check_pb";
import { checkProxies } from "./proxy-check";
import { rpcStream } from "./rpc";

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
      async function* responses() {
        yield failed("host:1");
        yield failed("host:2");
        yield create(ProxyCheckResponseSchema, {
          data: { case: "single", value: { valid: true } },
        });
        events.push("stream finished");
        yield end();
      }
      const result = yield* checkProxies(
        rpcStream("Test.Check", () => responses()),
        async (proxies) => {
          events.push(`remove ${proxies.map((p) => p.address).join(",")}`);
        },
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

async function* untilCancelled(signal: AbortSignal) {
  yield failed("host:1");
  // The server keeps checking until the client cancels.
  await new Promise((resolve) => {
    signal.addEventListener("abort", resolve, { once: true });
  });
  yield end();
}

effectTest("cancellation does not remove partially checked proxies", () =>
  Effect.gen(function* () {
    let removals = 0;
    let checked!: () => void;
    const progressed = new Promise<void>((resolve) => {
      checked = resolve;
    });
    const fiber = yield* Effect.forkChild(
      checkProxies(
        rpcStream("Test.Check", (signal) => untilCancelled(signal)),
        async () => {
          removals++;
        },
        () => {
          checked();
        },
      ),
    );
    yield* Effect.promise(() => progressed);
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    assert.equal(Exit.hasInterrupts(exit), true);
    assert.equal(removals, 0);
  }),
);

async function* incomplete() {
  yield failed("host:1");
}
async function* complete() {
  yield failed("host:1");
  yield end();
}

effectTest(
  "an incomplete stream or failed settings write cannot report success",
  () =>
    Effect.gen(function* () {
      const incompleteError = yield* Effect.flip(
        checkProxies(
          rpcStream("Test.Check", () => incomplete()),
          async () => {},
          () => {},
        ),
      );
      assert.match(incompleteError.message, /completion message/u);
      const writeError = yield* Effect.flip(
        checkProxies(
          rpcStream("Test.Check", () => complete()),
          async () => {
            throw new Error("write failed");
          },
          () => {},
        ),
      );
      assert.match(writeError.message, /write failed/u);
    }),
);
