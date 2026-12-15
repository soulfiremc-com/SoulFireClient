import { jest } from "bun:test";

import { Effect } from "effect";

/**
 * Moves fake time forward in 10 ms steps and lets each step's work run,
 * until `done` holds or `ms` have passed.
 *
 * Bun's fake timers leave `setImmediate` real, and Effect's scheduler yields
 * through it. So each `Effect.yieldNow` waits one macrotask, which runs the
 * microtasks and immediates that the step's timers queued, as well as the
 * fibers they woke.
 */
export const advance = (ms: number, done: () => boolean = () => false) =>
  Effect.gen(function* () {
    for (let elapsed = 0; elapsed < ms && !done(); elapsed += 10) {
      jest.advanceTimersByTime(10);
      yield* Effect.yieldNow;
    }
  });
