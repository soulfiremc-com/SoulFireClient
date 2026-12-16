import { callbackSignal } from "../lib/callback-signal.ts";
import { Effect } from "effect";

import { runTestPromise } from "@/tests/effect-test";

/**
 * A Deferred that test fixtures can also hand out as a Promise, for code that
 * expects one, such as Connect handlers, query functions and desktop bridges.
 * The test settles it with `resolve` or `reject`.
 */
export function deferred<A = void, E = never>() {
  const signal = callbackSignal<A, E>();
  return { ...signal, promise: runTestPromise(signal.await) };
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
