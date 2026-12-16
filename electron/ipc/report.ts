import { Cause, Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { TaggedError as TaggedFailure } from "effect/Schema";

class DesktopRequestError extends TaggedFailure<
  DesktopRequestError,
  { readonly brand: unique symbol }
>()("DesktopRequestError", { message: Schema.String }) {}

/** Electron serializes the error message across the bridge, including it in its own error output. */
export function reportIpc<A, E>(
  channel: string,
  operation: Effect.Effect<A, E>,
) {
  return operation.pipe(
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        if (Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt;
        const random = yield* SecureRandom.SecureRandom;
        const operationId = yield* random.uuidV4();
        const log = Cause.hasDies(cause)
          ? Effect.logError("Desktop IPC defect")
          : Effect.logWarning("Desktop IPC rejected");
        yield* log.pipe(Effect.annotateLogs({ channel, operationId }));
        return yield* DesktopRequestError.make({
          message: `Desktop request failed (${operationId})`,
        });
      }),
    ),
  );
}
