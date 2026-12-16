import { callbackSignal } from "@/lib/callback-signal.ts";
import { describe, expect } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Stream } from "effect";
import { MinecraftAccountProtoSchema } from "@/generated/soulfire/common_pb";
import {
  type DeviceCodeAuthResponse,
  DeviceCodeAuthResponseSchema,
} from "@/generated/soulfire/mc-auth_pb";
import {
  type DeviceCodeData,
  isDeviceCodeLoginEndedError,
  watchDeviceCodeLogin,
} from "@/lib/device-code-login.ts";
import { effectTest } from "@/tests/effect-test";

const watch = (
  stream: Stream.Stream<DeviceCodeAuthResponse, ConnectError>,
  onCode: (code: DeviceCodeData) => void = () => {},
  cancelled: Effect.Effect<undefined> = Effect.never,
) => watchDeviceCodeLogin(stream, onCode, cancelled);

const code = create(DeviceCodeAuthResponseSchema, {
  data: {
    case: "deviceCode",
    value: {
      userCode: "ABCD",
      verificationUri: "https://example.test",
      directVerificationUri: "https://example.test/?code=ABCD",
    },
  },
});

function account(profileId: string): DeviceCodeAuthResponse {
  return create(DeviceCodeAuthResponseSchema, {
    data: {
      case: "account",
      value: create(MinecraftAccountProtoSchema, { profileId }),
    },
  });
}

describe("watchDeviceCodeLogin", () => {
  effectTest("shows the code, then resolves with the account", () =>
    Effect.gen(function* () {
      const codes: DeviceCodeData[] = [];
      const result = yield* watch(
        Stream.fromIterable([code, account("a")]),
        (entry) => {
          codes.push(entry);
        },
      );

      expect(codes.map((entry) => entry.userCode)).toEqual(["ABCD"]);
      expect(result.outcome).toBe("account");
      expect(result.outcome === "account" && result.account.profileId).toBe(
        "a",
      );
    }),
  );

  effectTest("reports an error when the stream ends without an account", () =>
    Effect.gen(function* () {
      const result = yield* watch(Stream.fromIterable([code]));
      expect(
        result.outcome === "error" && isDeviceCodeLoginEndedError(result.error),
      ).toBe(true);
    }),
  );

  effectTest("reports stream failures", () =>
    Effect.gen(function* () {
      const cause = new ConnectError("down", Code.Unavailable);
      const result = yield* watch(Stream.fail(cause));
      expect(result).toEqual({
        outcome: "error",
        error: cause,
      });
    }),
  );

  effectTest("cancel stops the stream and settles as cancelled", () =>
    Effect.gen(function* () {
      const cancelled = callbackSignal();
      let stopped = false;
      const result = yield* watch(
        Stream.concat(Stream.fromIterable([code]), Stream.never).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              stopped = true;
            }),
          ),
        ),
        () => {
          cancelled.resolve(undefined);
        },
        cancelled.await,
      );
      expect(result).toEqual({ outcome: "cancelled" });
      expect(stopped).toBe(true);
    }),
  );
});
