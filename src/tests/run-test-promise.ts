import { Effect, flow } from "effect";

/**
 * Runs an Effect where a test runner or the code under test expects a
 * Promise, such as a test hook or a fake that must return one. A failure
 * rejects with its error.
 *
 * This file imports only Effect, so script tests that Node runs can use it.
 */
export function runTestPromise<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- Test runners and Promise-based fakes take Promises. Every Effect in the tests reaches them here.
  return Effect.runPromise(effect);
}

/** Fail a Promise-based fake with the exact value the caller should observe. */
export const failTestPromise = flow(Effect.fail, runTestPromise);
