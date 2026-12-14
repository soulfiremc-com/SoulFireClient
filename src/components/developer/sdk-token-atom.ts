import type { ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Atom } from "effect/reactivity";

/** The server returned an empty API token. */
export class EmptyApiTokenError extends TaggedFailure<
  EmptyApiTokenError,
  { readonly brand: unique symbol }
>()("EmptyApiTokenError", {}) {}

export type GenerateApiToken = () => Effect.Effect<string, ConnectError>;

/**
 * Generates an API token. Each component makes its own atom, so unmounting
 * stops a pending request.
 */
export const makeApiTokenAtom = () =>
  // The function is wrapped, because setting an atom to a function calls it.
  Atom.fn(({ generate }: { readonly generate: GenerateApiToken }) =>
    Effect.suspend(generate).pipe(
      Effect.filterOrFail(
        (token) => token.trim() !== "",
        () => EmptyApiTokenError.make({}),
      ),
    ),
  );
