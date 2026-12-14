import { Effect } from "effect";

function isPromiseLike<A>(value: PromiseLike<A> | A): value is PromiseLike<A> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "then" in value &&
    typeof value.then === "function"
  );
}

/**
 * Runs one Storybook interaction, such as a `userEvent` call, a `find*` query,
 * `waitFor` or an `expect` matcher, as an Effect.
 *
 * Storybook's instrumented functions return a Promise while the interactions
 * panel steps through a story and a plain value otherwise. A rejection or a
 * thrown assertion becomes a defect, so the play function fails with the
 * original error.
 */
export const perform = <A>(
  interaction: () => PromiseLike<A> | A,
): Effect.Effect<A> =>
  Effect.suspend(() => {
    const result = interaction();
    return isPromiseLike(result)
      ? Effect.promise(() => result)
      : Effect.succeed(result);
  });

/**
 * Builds a Storybook `play` function from a generator of Effect steps.
 *
 * Storybook awaits the Promise that `play` returns. This is the one place where
 * story interactions leave Effect.
 */
export function storyPlay<Context>(
  body: (context: Context) => Generator<Effect.Effect<unknown>, void, never>,
): (context: Context) => Promise<void> {
  return (context) =>
    // oxlint-disable-next-line eslint/no-restricted-properties -- Storybook awaits the Promise that a play function returns
    Effect.runPromise(Effect.gen(() => body(context)));
}
