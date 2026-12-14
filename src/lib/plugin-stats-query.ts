import { createRpcClient } from "@/lib/rpc";
import { appManagedRuntime } from "@/lib/runtime.ts";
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
    queryFn: ({ signal }): Promise<GetInstancePluginStatsResponse> =>
      // oxlint-disable-next-line eslint/no-restricted-properties -- TanStack Query's queryFn must return a Promise, so the query runs its Effect here.
      appManagedRuntime.runPromise(
        Effect.suspend(() => {
          const transport = createTransport();
          return transport === null
            ? Effect.succeed(
                create(GetInstancePluginStatsResponseSchema, { stats: [] }),
              )
            : createRpcClient(
                PluginStatsService,
                transport,
              ).getInstancePluginStats({ instanceId }, { signal });
        }),
      ),
    refetchInterval: pollingInterval(3000),
  });
}
