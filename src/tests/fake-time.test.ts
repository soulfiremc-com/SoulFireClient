import { afterEach, beforeEach, expect, jest } from "bun:test";

import { Clock, Duration, Effect, Fiber, Schedule } from "effect";

import { effectTest } from "@/tests/effect-test";
import { advance } from "@/tests/fake-time";

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

effectTest("runs the Promise and scheduler work that a step wakes", () =>
  Effect.gen(function* () {
    const events: string[] = [];
    yield* Effect.gen(function* () {
      yield* Effect.sleep(Duration.millis(10));
      events.push("woke");
      yield* Effect.promise(() => Promise.resolve());
      events.push("promise");
      yield* Effect.yieldNow;
      events.push("yield");
    }).pipe(Effect.forkChild({ startImmediately: true }));
    yield* advance(10);
    expect(events).toStrictEqual(["woke", "promise", "yield"]);
  }),
);

effectTest("lets a fiber run each step that fake time wakes", () =>
  Effect.gen(function* () {
    const wakes: number[] = [];
    const start = yield* Clock.currentTimeMillis;
    const fiber = yield* Effect.gen(function* () {
      for (let step = 0; step < 3; step++) {
        yield* Effect.sleep(Duration.millis(20));
        wakes.push((yield* Clock.currentTimeMillis) - start);
      }
    }).pipe(Effect.forkChild({ startImmediately: true }));
    yield* advance(40);
    expect(wakes).toStrictEqual([20, 40]);
    yield* advance(20);
    expect(wakes).toStrictEqual([20, 40, 60]);
    yield* Fiber.join(fiber);
  }),
);

effectTest("leaves a timer beyond the final partial step pending", () =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis;
    const timer = yield* Clock.currentTimeMillis.pipe(
      Effect.delay(Duration.millis(16)),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* advance(15);
    expect((yield* Clock.currentTimeMillis) - start).toBe(15);
    yield* advance(1);
    expect((yield* Fiber.join(timer)) - start).toBe(16);
  }),
);

effectTest("stops as soon as the condition holds", () =>
  Effect.gen(function* () {
    let ticks = 0;
    yield* Effect.sync(() => {
      ticks++;
    }).pipe(
      Effect.delay(Duration.millis(10)),
      Effect.repeat(Schedule.forever),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* advance(1000, () => ticks === 3);
    expect(ticks).toBe(3);
  }),
);
