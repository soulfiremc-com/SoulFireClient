import { Effect, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";

/** A desktop bridge call that failed, such as a file dialog or file write. */
export class DesktopCallError extends TaggedFailure<
  DesktopCallError,
  { readonly brand: unique symbol }
>()("DesktopCallError", {
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/** Runs a desktop bridge call as an effect. */
export const desktopCall = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      DesktopCallError.make({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
