import { Context, Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";

/** A new request ID on every run, including each retry of HELLO. */
export const newCastRequestId = Layer.build(SecureRandom.layerWebCrypto).pipe(
  Effect.flatMap((context) =>
    Context.get(context, SecureRandom.SecureRandom).uuidV4(),
  ),
  Effect.scoped,
);
