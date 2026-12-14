import { createRpcClient } from "@/lib/rpc";
import { runQueryEffect } from "@/lib/effect-query.ts";
import { fromSignedInServer } from "@/lib/web-rpc.ts";
import { pollingInterval } from "@/lib/polling-interval";
import { create } from "@bufbuild/protobuf";

import { queryOptions } from "@tanstack/react-query";
import {
  type GetInstancePluginStatsResponse,
  GetInstancePluginStatsResponseSchema,
  PluginStatsService,
} from "@/generated/soulfire/plugin_stats_pb";

/// Shared query options for an instance's per-plugin runtime statistics.
/// Polled every 3 seconds, keyed per instance so consumers share one cache
/// entry. Returns an empty result in demo mode (no transport).
export function pluginStatsQueryOptions(instanceId: string) {
  return queryOptions({
    queryKey: ["plugin-stats", instanceId],
    queryFn: ({ signal }) =>
      runQueryEffect(
        fromSignedInServer(
          (transport) =>
            createRpcClient(
              PluginStatsService,
              transport,
            ).getInstancePluginStats({ instanceId }, { signal }),
          (): GetInstancePluginStatsResponse =>
            create(GetInstancePluginStatsResponseSchema, { stats: [] }),
        ),
        signal,
      ),
    refetchInterval: pollingInterval(3000),
  });
}
