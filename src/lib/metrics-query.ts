import { createRpcClient } from "@/lib/rpc";
import { appManagedRuntime } from "@/lib/runtime.ts";
import { pollingInterval } from "@/lib/polling-interval";
import { Clock, Effect } from "effect";
import { create } from "@bufbuild/protobuf";
import type { Transport } from "@connectrpc/connect";
import { queryOptions } from "@tanstack/react-query";
import { demoInstanceMetrics } from "@/demo-data.ts";
import {
  type GetInstanceMetricsResponse,
  GetInstanceMetricsResponseSchema,
  MetricsService,
} from "@/generated/soulfire/metrics_pb";
import { mergeSnapshots } from "@/lib/metrics-utils";
import { queryKeys } from "@/lib/query-keys.ts";

export function instanceMetricsQueryOptions(
  transport: Transport | null,
  instanceId: string,
) {
  // oxlint-disable-next-line tanstack-query/exhaustive-deps -- The query cache is scoped to the authentication session and cleared when its transport credentials change.
  return queryOptions({
    queryKey: queryKeys.instanceMetrics(instanceId),
    queryFn: ({
      client: queryClient,
      queryKey,
      signal,
    }): Promise<GetInstanceMetricsResponse> =>
      // oxlint-disable-next-line eslint/no-restricted-properties -- TanStack Query's queryFn must return a Promise, so the query runs its Effect here.
      appManagedRuntime.runPromise(
        Effect.gen(function* () {
          if (!transport) {
            const now = yield* Clock.currentTimeMillis;
            return demoInstanceMetrics(now);
          }

          const previous =
            queryClient.getQueryData<GetInstanceMetricsResponse>(queryKey);
          const since = previous?.snapshots.at(-1)?.timestamp;

          const client = createRpcClient(MetricsService, transport);
          const response = yield* client.getInstanceMetrics(
            since ? { instanceId, since } : { instanceId },
            { signal },
          );

          if (!previous || !since) {
            return response;
          }

          return create(GetInstanceMetricsResponseSchema, {
            snapshots: mergeSnapshots(previous.snapshots, response.snapshots),
            distributions: response.distributions ?? previous.distributions,
          });
        }),
      ),
    refetchInterval: pollingInterval(3000),
  });
}
