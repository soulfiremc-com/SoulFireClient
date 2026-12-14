import { Effect, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";

/**
 * A Promise-based call outside Effect that failed, such as a desktop bridge
 * call, a router navigation or a query cache refresh.
 */
export class ExternalCallError extends TaggedFailure<
  ExternalCallError,
  { readonly brand: unique symbol }
>()("ExternalCallError", {
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/** Runs a Promise-based call as an effect with a typed failure. */
export const externalCall = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      ExternalCallError.make({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
