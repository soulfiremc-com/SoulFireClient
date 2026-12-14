import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "@bufbuild/protobuf";
import { Effect, Exit, Fiber } from "effect";
import { ProxyCheckResponseSchema } from "@/generated/soulfire/proxy-check_pb";
import { checkProxies } from "./proxy-check";
import { rpcStream } from "./rpc";

const failed = (address: string) =>
  create(ProxyCheckResponseSchema, {
    data: { case: "single", value: { valid: false, proxy: { address } } },
  });
const end = () =>
  create(ProxyCheckResponseSchema, { data: { case: "end", value: {} } });

test("consumes progress before removing failed proxies in one batch", async () => {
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
  const result = await Effect.runPromise(
    checkProxies(
      rpcStream("Test.Check", () => responses()),
      async (proxies) => {
        events.push(`remove ${proxies.map((p) => p.address).join(",")}`);
      },
      ({ success, failed: failedCount }) => {
        events.push(`progress ${success + failedCount}`);
      },
    ),
  );
  assert.deepEqual(result, { success: 1, failed: 2 });
  assert.deepEqual(events, [
    "progress 1",
    "progress 2",
    "progress 3",
    "stream finished",
    "remove host:1,host:2",
  ]);
});

async function* untilCancelled(signal: AbortSignal) {
  yield failed("host:1");
  // The server keeps checking until the client cancels.
  await new Promise((resolve) => {
    signal.addEventListener("abort", resolve, { once: true });
  });
  yield end();
}

test("cancellation does not remove partially checked proxies", async () => {
  let removals = 0;
  let checked!: () => void;
  const progressed = new Promise<void>((resolve) => {
    checked = resolve;
  });
  const fiber = Effect.runFork(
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
  await progressed;
  await fiber.pipe(Fiber.interrupt, Effect.runPromise);
  const exit = await fiber.pipe(Fiber.await, Effect.runPromise);
  assert.equal(Exit.hasInterrupts(exit), true);
  assert.equal(removals, 0);
});

async function* incomplete() {
  yield failed("host:1");
}
async function* complete() {
  yield failed("host:1");
  yield end();
}

test("an incomplete stream or failed settings write cannot report success", async () => {
  await assert.rejects(
    Effect.runPromise(
      checkProxies(
        rpcStream("Test.Check", () => incomplete()),
        async () => {},
        () => {},
      ),
    ),
    /completion message/u,
  );
  await assert.rejects(
    Effect.runPromise(
      checkProxies(
        rpcStream("Test.Check", () => complete()),
        async () => {
          throw new Error("write failed");
        },
        () => {},
      ),
    ),
    /write failed/u,
  );
});
