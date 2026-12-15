import { expect } from "bun:test";
import { Effect, Fiber } from "effect";
import { effectTest } from "@/tests/effect-test";
import { gatedCalls } from "@/tests/gated-calls";

effectTest("releases held calls one at a time in the order they started", () =>
  Effect.gen(function* () {
    const calls = gatedCalls();
    const first = yield* Effect.forkChild(calls.hold("first"));
    const second = yield* Effect.forkChild(calls.hold("second"));
    yield* calls.releaseNext;
    expect(calls.order).toEqual(["start first", "start second", "end first"]);
    expect(second.pollUnsafe()).toBeUndefined();
    yield* calls.releaseNext;
    yield* Fiber.join(first);
    yield* Fiber.join(second);
    expect(calls.order).toEqual([
      "start first",
      "start second",
      "end first",
      "end second",
    ]);
  }),
);

effectTest("does nothing when no call waits", () =>
  Effect.gen(function* () {
    const calls = gatedCalls();
    yield* calls.releaseNext;
    expect(calls.order).toEqual([]);
  }),
);
