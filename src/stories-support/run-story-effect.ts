import { Effect, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";

export class StoryError extends TaggedFailure<
  StoryError,
  { readonly brand: unique symbol }
>()("StoryError", { message: Schema.String }) {}

/**
 * Runs one Effect step of a Storybook story. Storybook awaits the Promise that
 * a `play` function returns, so this is where a story step leaves Effect.
 */
export function runStoryEffect<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- Storybook hooks, waitFor callbacks, route loaders and browser API fakes need Promises, so each story step runs its Effect here.
  return Effect.runPromise(effect);
}
