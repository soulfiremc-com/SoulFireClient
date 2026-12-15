import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { deferred, pending, untilAborted } from "@/tests/deferred";
import { effectTest } from "@/tests/effect-test";

test("a resolved deferred settles its promise with the value", async () => {
  const gate = deferred<number>();
  gate.resolve(1);
  gate.resolve(2);
  expect(await gate.promise).toBe(1);
});

test("a rejected deferred rejects its promise with the original error", async () => {
  const gate = deferred();
  const error = new Error("boom");
  gate.reject(error);
  expect(await Promise.allSettled([gate.promise])).toEqual([
    { status: "rejected", reason: error },
  ]);
});

effectTest("an Effect waits on the deferred until a fixture resolves it", () =>
  Effect.gen(function* () {
    const gate = deferred<string>();
    const fiber = yield* gate.await.pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    expect(fiber.pollUnsafe()).toBeUndefined();
    gate.resolve("open");
    const value = yield* Fiber.join(fiber);
    expect(value).toBe("open");
  }),
);

test("untilAborted resolves when the signal aborts, or at once if it already has", async () => {
  const controller = new AbortController();
  let done = false;
  const waiting = untilAborted(controller.signal).then(() => {
    done = true;
    return done;
  });
  await Promise.resolve();
  expect(done).toBe(false);
  controller.abort();
  await waiting;
  expect(done).toBe(true);
  await untilAborted(controller.signal);
});

test("pending never settles", async () => {
  const result = await Promise.race([
    pending().then(() => "settled"),
    Promise.resolve("still pending"),
  ]);
  expect(result).toBe("still pending");
});
