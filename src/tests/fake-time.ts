import { jest } from "bun:test";

import { Effect } from "effect";

/**
 * Moves fake time forward in 10 ms steps and lets each step's work run,
 * until `done` holds or `ms` have passed.
 *
 * A timer can resume a Promise that queues another fiber. Let its microtask
 * run before yielding to the scheduler so that fiber runs before the next step.
 */
export const advance = (ms: number, done: () => boolean = () => false) =>
  Effect.gen(function* () {
    for (let elapsed = 0; elapsed < ms && !done(); elapsed += 10) {
      jest.advanceTimersByTime(Math.min(10, ms - elapsed));
      yield* Effect.promise(() => Promise.resolve());
      yield* Effect.yieldNow;
    }
  });
