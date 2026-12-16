import { callbackSignal } from "@/lib/callback-signal.ts";
import { describe, expect } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Stream } from "effect";
import { MinecraftAccountProtoSchema } from "@/generated/soulfire/common_pb";
import {
  type CredentialsAuthResponse,
  CredentialsAuthResponseSchema,
} from "@/generated/soulfire/mc-auth_pb";
import {
  type CredentialLoginProgress,
  collectCredentialLogins,
} from "@/lib/credential-login-stream.ts";
import { effectTest } from "@/tests/effect-test";

function success(profileId: string): CredentialsAuthResponse {
  return create(CredentialsAuthResponseSchema, {
    data: {
      case: "oneSuccess",
      value: {
        account: create(MinecraftAccountProtoSchema, { profileId }),
      },
    },
  });
}

const failure = create(CredentialsAuthResponseSchema, {
  data: { case: "oneFailure", value: {} },
});
const end = create(CredentialsAuthResponseSchema, {
  data: { case: "end", value: {} },
});

const collect = (
  stream: Stream.Stream<CredentialsAuthResponse, ConnectError>,
  total: number,
  onProgress: (progress: CredentialLoginProgress) => void = () => {},
  cancelled: Effect.Effect<undefined> = Effect.never,
) => collectCredentialLogins(stream, total, onProgress, cancelled);

function profileIds(accounts: { profileId: string }[]) {
  return accounts.map((account) => account.profileId);
}

describe("collectCredentialLogins", () => {
  effectTest("completes on end and reports progress", () =>
    Effect.gen(function* () {
      const progress: CredentialLoginProgress[] = [];
      const result = yield* collect(
        Stream.fromIterable([success("a"), failure, success("b"), end]),
        3,
        (entry) => {
          progress.push(entry);
        },
      );
      expect(result.outcome).toBe("complete");
      expect(profileIds(result.accounts)).toEqual(["a", "b"]);
      expect(result.failed).toBe(1);
      expect(progress.at(-1)).toEqual({
        checked: 3,
        total: 3,
        success: 2,
        failed: 1,
      });
    }),
  );

  effectTest("keeps signed in accounts when the stream fails", () =>
    Effect.gen(function* () {
      const cause = new ConnectError("down", Code.Unavailable);
      const result = yield* collect(
        Stream.concat(Stream.fromIterable([success("a")]), Stream.fail(cause)),
        2,
      );
      expect(result.outcome).toBe("error");
      expect(result.error).toBe(cause);
      expect(profileIds(result.accounts)).toEqual(["a"]);
    }),
  );

  effectTest("treats a stream that closes without end as an error", () =>
    Effect.gen(function* () {
      const result = yield* collect(Stream.fromIterable([success("a")]), 2);
      expect(result.outcome).toBe("error");
      expect(profileIds(result.accounts)).toEqual(["a"]);
    }),
  );

  effectTest("keeps signed in accounts on cancel and stops the stream", () =>
    Effect.gen(function* () {
      const cancelled = callbackSignal();
      let stopped = false;
      const result = yield* collect(
        Stream.concat(Stream.fromIterable([success("a")]), Stream.never).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              stopped = true;
            }),
          ),
        ),
        2,
        // Cancel after the first message arrives.
        () => {
          cancelled.resolve(undefined);
        },
        cancelled.await,
      );

      expect(stopped).toBe(true);
      expect(result.outcome).toBe("cancelled");
      expect(profileIds(result.accounts)).toEqual(["a"]);
    }),
  );
});
