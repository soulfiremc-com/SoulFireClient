import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { MinecraftAccountProto_OnlineSimpleJavaDataSchema } from "@/generated/soulfire/common_pb";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Option, Schema } from "effect";
import { parseJson, encodeIndentedJson } from "@/lib/json.ts";
import type { ProfileRoot } from "@/lib/types";

/** A profile file that could not be read, picked, saved, or parsed. */
export class ProfileFileError extends TaggedFailure<
  ProfileFileError,
  { readonly brand: unique symbol }
>()("ProfileFileError", {
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

export const profileFileError = (cause: unknown) =>
  ProfileFileError.make({
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  });

export function serializeProfileFile(profile: ProfileRoot) {
  return encodeIndentedJson({
    ...profile,
    accounts: profile.accounts.map((account) => {
      if (account.accountData.case !== "onlineSimpleJavaData") return account;
      return {
        ...account,
        accountData: {
          ...account.accountData,
          value: {
            ...account.accountData.value,
            expireTimeMs: account.accountData.value.expireTimeMs.toString(),
          },
        },
      };
    }),
  });
}

export const parseProfileFile = Effect.fn("parseProfileFile")(function* (
  content: string,
) {
  const parsed = parseJson(content);
  if (Option.isNone(parsed))
    return yield* profileFileError(
      new SyntaxError("The profile file is not valid JSON"),
    );
  return yield* Effect.try({
    try: () => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- profile files are user-provided JSON that convertFromServerProto and fromJson validate when the profile is applied
      const profile = parsed.value as ProfileRoot;
      // Parsing returned fresh objects, so the accounts can be decoded in place.
      for (const account of profile.accounts) {
        if (account.accountData.case !== "onlineSimpleJavaData") continue;
        account.accountData = {
          case: "onlineSimpleJavaData",
          value: fromJson(
            MinecraftAccountProto_OnlineSimpleJavaDataSchema,
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- profile files are user-provided JSON that convertFromServerProto and fromJson validate when the profile is applied
            account.accountData.value as unknown as JsonValue,
            { ignoreUnknownFields: true },
          ),
        };
      }
      return profile;
    },
    catch: profileFileError,
  });
});
