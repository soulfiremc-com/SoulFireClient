import type { ConnectError } from "@connectrpc/connect";
import { Deferred, Effect, Stream } from "effect";
import type { CredentialsAuthResponse } from "@/generated/soulfire/mc-auth_pb";
import type { ProfileAccount } from "@/lib/types.ts";

export interface CredentialLoginProgress {
  checked: number;
  total: number;
  success: number;
  failed: number;
}

export type CredentialLoginOutcome = "complete" | "cancelled" | "error";

export interface CredentialLoginResult {
  outcome: CredentialLoginOutcome;
  /** Accounts that signed in, including those from before a cancel or error. */
  accounts: ProfileAccount[];
  failed: number;
  error?: ConnectError;
}

/**
 * Reads one credential login stream and counts its results. It settles when
 * the server sends "end", once `cancelled` completes, which stops the
 * stream, or when the stream fails or closes early. Every outcome keeps the
 * accounts that already signed in, so the caller can save them.
 */
export const collectCredentialLogins = Effect.fn("collectCredentialLogins")(
  function* (
    stream: Stream.Stream<CredentialsAuthResponse, ConnectError>,
    total: number,
    onProgress: (progress: CredentialLoginProgress) => void,
    cancelled: Deferred.Deferred<undefined>,
  ) {
    const accounts: ProfileAccount[] = [];
    let success = 0;
    let failed = 0;
    let ended = false;
    const result = (
      outcome: CredentialLoginOutcome,
      error?: ConnectError,
    ): CredentialLoginResult => ({
      outcome,
      accounts: [...accounts],
      failed,
      ...(error === undefined ? {} : { error }),
    });
    const report = () => {
      onProgress({ checked: success + failed, total, success, failed });
    };

    const login = stream.pipe(
      Stream.runForEachWhile((response) =>
        Effect.sync(() => {
          const data = response.data;
          if (data.case === "end") {
            ended = true;
            return false;
          }
          if (data.case === "oneSuccess") {
            if (data.value.account) accounts.push(data.value.account);
            success++;
            report();
          } else if (data.case === "oneFailure") {
            failed++;
            report();
          }
          return true;
        }),
      ),
      // A stream that closes without "end" did not finish its work.
      Effect.map(() => result(ended ? "complete" : "error")),
      Effect.catch((error) => Effect.succeed(result("error", error))),
    );
    return yield* Effect.raceFirst(
      login,
      Deferred.await(cancelled).pipe(Effect.map(() => result("cancelled"))),
    );
  },
);
