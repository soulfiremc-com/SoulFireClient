import { Deferred, Effect, Exit } from "effect";

import { runTestPromise } from "@/tests/effect-test";

/**
 * A Deferred that test fixtures can also hand out as a Promise, for code that
 * expects one, such as Connect handlers, query functions and desktop bridges.
 * The test settles it with `resolve` or `reject`.
 */
export function deferred<A = void>() {
  const self = Deferred.makeUnsafe<A>();
  const wait = Deferred.await(self);
  return {
    /** Waits in an Effect test body. A rejection is a defect there. */
    await: wait,
    /** Settles when the Deferred does. A rejection carries the original error. */
    promise: runTestPromise(wait),
    resolve: (value: A) => {
      Deferred.doneUnsafe(self, Exit.succeed(value));
    },
    // The rejection stands for a failing dependency, not a typed failure of
    // the test, so it settles the Deferred as a defect.
    reject: (error: unknown) => {
      Deferred.doneUnsafe(self, Exit.die(error));
    },
  };
}

export type TestDeferred<A = void> = ReturnType<typeof deferred<A>>;

/** Resolves when the signal aborts, such as when a client cancels a stream. */
export const untilAborted = (signal: AbortSignal) =>
  Effect.callback<undefined>((resume) => {
    const onAbort = () => {
      resume(Effect.undefined);
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    return Effect.sync(() => {
      signal.removeEventListener("abort", onAbort);
    });
  }).pipe(runTestPromise);

/** A Promise that never settles, such as a request that hangs. */
export const pending = <A = never>(): Promise<A> =>
  runTestPromise(Effect.never);
