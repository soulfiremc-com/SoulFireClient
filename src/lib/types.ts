import { create, type JsonValue } from "@bufbuild/protobuf";
import {
  type MinecraftAccountProto,
  type MinecraftAccountProto_AccountTypeProto,
  MinecraftAccountProtoSchema,
  type ProxyProto,
  type ProxyProto_Type,
  ProxyProtoSchema,
  type SettingsNamespace,
  SettingsNamespace_SettingsEntrySchema,
  SettingsNamespaceSchema,
} from "@/generated/soulfire/common_pb";
import {
  type InstanceConfig,
  InstanceConfigSchema,
  type InstanceInfo,
} from "@/generated/soulfire/instance_pb";
import type {
  ServerConfig,
  ServerInfoResponse,
} from "@/generated/soulfire/server_pb";
import { jsonToValue, valueToJson } from "@/lib/protobuf.ts";

import { Record as Rec } from "effect";

export const SF_SERVER_TYPES = ["integrated", "dedicated"] as const;
export type SFServerType = (typeof SF_SERVER_TYPES)[number];

export interface BaseSettings {
  settings: Record<string, Record<string, JsonValue>>;
}

export type ProfileRoot = BaseSettings & {
  accounts: ProfileAccount[];
  proxies: ProfileProxy[];
};

export const GENERATE_ACCOUNTS_MODES = [
  "IGNORE_EXISTING",
  "REPLACE_EXISTING",
  "REPLACE_ALL",
] as const;
export type GenerateAccountsMode = (typeof GENERATE_ACCOUNTS_MODES)[number];

export type ServerInfoQueryData = ServerInfoResponse & {
  profile: BaseSettings;
};

export type InstanceInfoQueryData = InstanceInfo & {
  id: string;
  profile: ProfileRoot;
};

export function getEnumKeyByValue<E extends Record<string, unknown>>(
  enumObj: E,
  value: E[keyof E],
): keyof E {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- generic enum helpers cannot express that Object.entries keys and values belong to the enum type
  return Rec.toEntries(enumObj).find(([, v]) => v === value)?.[0] as keyof E;
}

export function getEnumEntries<E extends Record<string, unknown>>(
  enumObj: E,
): {
  key: keyof E;
  value: E[keyof E];
}[] {
  return Rec.toEntries(enumObj)
    .filter(([key]) => Number.isNaN(Number.parseInt(key, 10)))
    .map(([key, value]) => ({
      key,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- generic enum helpers cannot express that Object.entries keys and values belong to the enum type
      value: value as E[keyof E],
    }));
}

export function mapUnionToValue<U, V>(
  union: U,
  map: (u: U) => Exclude<V, void>,
): V {
  return map(union);
}

export interface ProfileAccount {
  type: MinecraftAccountProto_AccountTypeProto;
  profileId: string;
  lastKnownName: string;
  accountData: MinecraftAccountProto["accountData"];
  config: SettingsNamespace[];
  persistentMetadata: SettingsNamespace[];
}

export interface ProfileProxy {
  type: ProxyProto_Type;
  address: string;
  username?: string | undefined;
  password?: string | undefined;
}

export function toSettingsNamespace(
  namespace: string,
  entries: Record<string, JsonValue>,
): SettingsNamespace {
  return create(SettingsNamespaceSchema, {
    namespace,
    entries: Rec.toEntries(entries).map(([key, value]) =>
      create(SettingsNamespace_SettingsEntrySchema, {
        key,
        value: jsonToValue(value),
      }),
    ),
  });
}

export function toMinecraftAccountProto(
  account: ProfileAccount,
): MinecraftAccountProto {
  return create(MinecraftAccountProtoSchema, account);
}

export function toProxyProto(proxy: ProfileProxy): ProxyProto {
  return create(ProxyProtoSchema, proxy);
}

export function convertToInstanceProto(data: ProfileRoot): InstanceConfig {
  return create(InstanceConfigSchema, {
    settings: Rec.toEntries(data.settings).map(([key, value]) =>
      toSettingsNamespace(key, value),
    ),
    accounts: data.accounts.map(toMinecraftAccountProto),
    proxies: data.proxies.map(toProxyProto),
    persistentMetadata: [],
  });
}

function settingsFromProto(
  namespaces: readonly SettingsNamespace[],
): BaseSettings["settings"] {
  return Rec.fromEntries(
    namespaces.map((namespace) => [
      namespace.namespace,
      Rec.fromEntries(
        namespace.entries.map((entry) => [entry.key, valueToJson(entry.value)]),
      ),
    ]),
  );
}

export function convertFromInstanceProto(data?: InstanceConfig): ProfileRoot {
  return {
    settings: settingsFromProto(data?.settings ?? []),
    accounts: data?.accounts ?? [],
    proxies: data?.proxies ?? [],
  };
}

export function convertFromServerProto(data: ServerConfig): BaseSettings {
  return { settings: settingsFromProto(data.settings) };
}
