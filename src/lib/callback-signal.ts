import { Effect, Exit } from "effect";

/**
 * One-shot bridge for synchronous event handlers. A callback can fire before
 * the consuming fiber starts. Interrupted waiters detach without cancelling others.
 */
export function callbackSignal<A = undefined, E = never>() {
  let settled: Exit.Exit<A, E> | undefined;
  const waiting = new Set<(result: Exit.Exit<A, E>) => void>();
  const wait = Effect.callback<A, E>((resume) => {
    if (settled) {
      resume(settled);
      return Effect.void;
    }
    waiting.add(resume);
    return Effect.sync(() => {
      waiting.delete(resume);
    });
  });
  const settle = (result: Exit.Exit<A, E>) => {
    if (settled) return;
    settled = result;
    for (const resume of waiting) resume(result);
    waiting.clear();
  };
  return {
    await: wait,
    resolve: (value: A) => {
      settle(Exit.succeed(value));
    },
    reject: (error: E) => {
      settle(Exit.fail(error));
    },
  };
}

export type CallbackSignal<A = undefined, E = never> = ReturnType<
  typeof callbackSignal<A, E>
>;
