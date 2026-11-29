import { createRpcClient } from "@/lib/rpc";
import { pollingInterval } from "@/lib/polling-interval";
import { Effect } from "effect";
import { create } from "@bufbuild/protobuf";

import { queryOptions } from "@tanstack/react-query";
import {
  type GetInstancePluginStatsResponse,
  GetInstancePluginStatsResponseSchema,
  PluginStatsService,
} from "@/generated/soulfire/plugin_stats_pb";
import { createTransport } from "@/lib/web-rpc.ts";

/// Shared query options for an instance's per-plugin runtime statistics.
/// Polled every 3 seconds, keyed per instance so consumers share one cache
/// entry. Returns an empty result in demo mode (no transport).
export function pluginStatsQueryOptions(instanceId: string) {
  return queryOptions({
    queryKey: ["plugin-stats", instanceId],
    queryFn: async ({ signal }): Promise<GetInstancePluginStatsResponse> => {
      const transport = createTransport();
      if (transport === null) {
        return create(GetInstancePluginStatsResponseSchema, { stats: [] });
      }

      const service = createRpcClient(PluginStatsService, transport);
      return Effect.runPromise(
        service.getInstancePluginStats({ instanceId }, { signal }),
      );
    },
    refetchInterval: pollingInterval(3000),
  });
}
