import { createRpcClient } from "@/lib/rpc";
import { appManagedRuntime } from "@/lib/runtime.ts";
import { pollingInterval } from "@/lib/polling-interval";
import { Clock, Effect } from "effect";
import { create } from "@bufbuild/protobuf";
import type { Transport } from "@connectrpc/connect";
import { queryOptions } from "@tanstack/react-query";
import {
  type GetServerMetricsResponse,
  GetServerMetricsResponseSchema,
  MetricsService,
} from "@/generated/soulfire/metrics_pb";
import { demoServerMetrics } from "@/demo-data.ts";
import { mergeSnapshots } from "@/lib/metrics-utils";
import { queryKeys } from "@/lib/query-keys.ts";

export function serverMetricsQueryOptions(transport: Transport | null) {
  // oxlint-disable-next-line tanstack-query/exhaustive-deps -- The query cache is scoped to the authentication session and cleared when its transport credentials change.
  return queryOptions({
    queryKey: queryKeys.serverMetrics(),
    queryFn: ({
      client: queryClient,
      queryKey,
      signal,
    }): Promise<GetServerMetricsResponse> =>
      // oxlint-disable-next-line eslint/no-restricted-properties -- TanStack Query's queryFn must return a Promise, so the query runs its Effect here.
      appManagedRuntime.runPromise(
        Effect.gen(function* () {
          if (!transport) {
            const now = yield* Clock.currentTimeMillis;
            return demoServerMetrics(now);
          }

          const previous =
            queryClient.getQueryData<GetServerMetricsResponse>(queryKey);
          const since = previous?.snapshots.at(-1)?.timestamp;

          const client = createRpcClient(MetricsService, transport);
          const response = yield* client.getServerMetrics(
            since ? { since } : {},
            { signal },
          );

          if (!previous || !since) {
            return response;
          }

          return create(GetServerMetricsResponseSchema, {
            snapshots: mergeSnapshots(previous.snapshots, response.snapshots),
          });
        }),
      ),
    refetchInterval: pollingInterval(3000),
  });
}
