import { jest } from "bun:test";
import { setImmediate as nextTurn } from "node:timers/promises";

/**
 * Moves fake time forward in 10 ms steps and lets each step's work run,
 * until `done` holds or `ms` have passed.
 */
export async function advance(ms: number, done = () => false) {
  for (let elapsed = 0; elapsed < ms && !done(); elapsed += 10) {
    jest.advanceTimersByTime(10);
    await nextTurn();
  }
}
