import type { ConnectError } from "@connectrpc/connect";
import { Deferred, Effect, Schema, Stream } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import type { DeviceCodeAuthResponse } from "@/generated/soulfire/mc-auth_pb";
import type { ProfileAccount } from "@/lib/types.ts";

export interface DeviceCodeData {
  userCode: string;
  verificationUri: string;
  directVerificationUri: string;
}

/** The sign-in stream closed before it sent an account. */
export class DeviceCodeLoginEndedError extends TaggedFailure<
  DeviceCodeLoginEndedError,
  { readonly brand: unique symbol }
>()("DeviceCodeLoginEndedError", {}) {
  override get message() {
    return "Sign-in ended early";
  }
}

export const isDeviceCodeLoginEndedError = Schema.is(DeviceCodeLoginEndedError);

export type DeviceCodeLoginResult =
  | { outcome: "account"; account: ProfileAccount }
  | { outcome: "cancelled" }
  | { outcome: "error"; error: ConnectError | DeviceCodeLoginEndedError };

/**
 * Reads one device code login stream. It settles with the signed in account,
 * as cancelled once `cancelled` completes, which stops the stream, or with
 * the error when the stream fails or ends without an account.
 */
export const watchDeviceCodeLogin = Effect.fn("watchDeviceCodeLogin")(
  function* (
    stream: Stream.Stream<DeviceCodeAuthResponse, ConnectError>,
    onCode: (code: DeviceCodeData) => void,
    cancelled: Deferred.Deferred<undefined>,
  ) {
    let account: ProfileAccount | undefined;
    const login = stream.pipe(
      Stream.runForEachWhile((response) =>
        Effect.sync(() => {
          const data = response.data;
          if (data.case === "account") {
            account = data.value;
            return false;
          }
          if (data.case === "deviceCode") {
            onCode({
              userCode: data.value.userCode,
              verificationUri: data.value.verificationUri,
              directVerificationUri: data.value.directVerificationUri,
            });
          }
          return true;
        }),
      ),
      Effect.map((): DeviceCodeLoginResult =>
        account === undefined
          ? { outcome: "error", error: DeviceCodeLoginEndedError.make({}) }
          : { outcome: "account", account },
      ),
      Effect.catch((error) =>
        Effect.succeed<DeviceCodeLoginResult>({ outcome: "error", error }),
      ),
    );
    return yield* Effect.raceFirst(
      login,
      Deferred.await(cancelled).pipe(
        Effect.as<DeviceCodeLoginResult>({ outcome: "cancelled" }),
      ),
    );
  },
);
