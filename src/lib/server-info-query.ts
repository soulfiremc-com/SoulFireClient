import { createRpcClient } from "@/lib/rpc";
import { runQueryEffect } from "@/lib/effect-query.ts";
import { pollingInterval } from "@/lib/polling-interval";
import { Effect } from "effect";
import { create } from "@bufbuild/protobuf";
import type { Transport } from "@connectrpc/connect";
import { queryOptions } from "@tanstack/react-query";
import {
  demoServerSettings,
  demoServerSettingsDefinitions,
} from "@/demo-data.ts";
import {
  type ServerConfig,
  ServerConfigSchema,
  ServerInfoResponseSchema,
  ServerService,
} from "@/generated/soulfire/server_pb";
import {
  convertFromServerProto,
  type ServerInfoQueryData,
} from "@/lib/types.ts";
import { queryKeys } from "@/lib/query-keys.ts";
import { TaggedError as TaggedFailure } from "effect/Schema";

class MissingServerConfig extends TaggedFailure<
  MissingServerConfig,
  { readonly brand: unique symbol }
>()("MissingServerConfig", {}) {
  override get message() {
    return "The server response is missing the server config";
  }
}

/**
 * Server settings, definitions, and plugins. The server requires the
 * READ_SERVER_CONFIG permission, so check it before enabling this query.
 */
export function serverInfoQueryOptions(transport: Transport | null) {
  // oxlint-disable-next-line tanstack-query/exhaustive-deps -- The query cache is scoped to the authentication session and cleared when its transport credentials change.
  return queryOptions({
    queryKey: queryKeys.serverInfo(),
    queryFn: ({ signal }) =>
      runQueryEffect(serverInfo(transport, signal), signal),
    refetchInterval: pollingInterval(3000),
  });
}

const serverInfo = Effect.fn("serverInfo")(function* (
  transport: Transport | null,
  signal: AbortSignal,
) {
  if (transport === null) {
    const serverConfig: ServerConfig = create(ServerConfigSchema, {
      settings: [],
    });
    return {
      ...create(ServerInfoResponseSchema, {
        config: serverConfig,
        settingsDefinitions: demoServerSettingsDefinitions,
        serverSettings: demoServerSettings,
        plugins: [],
      }),
      config: serverConfig,
      profile: convertFromServerProto(serverConfig),
    } satisfies ServerInfoQueryData;
  }
  const result = yield* createRpcClient(ServerService, transport).getServerInfo(
    {},
    { signal },
  );
  if (!result.config) return yield* MissingServerConfig.make({});
  return {
    ...result,
    profile: convertFromServerProto(result.config),
  } satisfies ServerInfoQueryData;
});
