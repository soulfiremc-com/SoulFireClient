import { runAppPromise } from "@/lib/runtime";
import { useAtomAction } from "@/hooks/use-atom-action";
import { useAtomValue } from "@effect/atom-react";
import { Cause, Effect } from "effect";
import { Atom, AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { verifyServerConnection } from "@/lib/server-connection";

interface ServerConnection {
  readonly address: string;
  readonly token: string;
  readonly onConnected: (address: string, token: string) => Promise<void>;
}

/**
 * Checks the server, then signs in with the normalized address. Unmounting
 * the form interrupts the check, which cancels the request.
 */
export const makeServerConnectionAtom = () =>
  Atom.fn(
    Effect.fn("connectToServer")(function* ({
      address,
      token,
      onConnected,
    }: ServerConnection) {
      const normalizedAddress = yield* verifyServerConnection(address, token);
      yield* Effect.promise(() => onConnected(normalizedAddress, token.trim()));
    }),
  );

/** The failure a form shows, or `null` while there is none. */
export function connectionError(
  result: AsyncResult.AsyncResult<unknown, unknown>,
): unknown {
  if (result.waiting || !AsyncResult.isFailure(result)) return null;
  if (Cause.hasInterruptsOnly(result.cause)) return null;
  return Cause.squash(result.cause);
}

export function useServerConnection(
  onConnected: (address: string, token: string) => Promise<void>,
) {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [atom] = useState(makeServerConnectionAtom);
  const result = useAtomValue(atom);
  const connectNow = useAtomAction(atom);
  const connecting = result.waiting;

  return {
    // A second submit while connecting is ignored.
    connect: (address: string, token: string) =>
      connecting
        ? Promise.resolve()
        : runAppPromise(
            connectNow({ address, token, onConnected }).pipe(Effect.asVoid),
          ),
    connecting,
    error: connectionError(result),
  };
}
