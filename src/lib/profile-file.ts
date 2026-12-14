import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { MinecraftAccountProto_OnlineSimpleJavaDataSchema } from "@/generated/soulfire/common_pb";
import { Option } from "effect";
import { parseJson, stringifyJson } from "@/lib/json.ts";
import type { ProfileRoot } from "@/lib/types";

export function serializeProfileFile(profile: ProfileRoot): string {
  return stringifyJson(
    {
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
    },
    { indent: true },
  );
}

export function parseProfileFile(content: string): ProfileRoot {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- profile files are user-provided JSON that convertFromServerProto and fromJson validate when the profile is applied
  const profile = Option.getOrThrowWith(
    parseJson(content),
    () => new SyntaxError("The profile file is not valid JSON"),
  ) as ProfileRoot;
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
}
