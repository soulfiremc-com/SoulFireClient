import { createRpcClient } from "@/lib/rpc";
import { appManagedRuntime } from "@/lib/runtime.ts";
import { pollingInterval } from "@/lib/polling-interval";
import { Effect } from "effect";
import type { Transport } from "@connectrpc/connect";
import { queryOptions } from "@tanstack/react-query";
import { demoBotList } from "@/demo-data.ts";
import { type BotListResponse, BotService } from "@/generated/soulfire/bot_pb";
import { createTransport } from "@/lib/web-rpc.ts";
import { shareBotListData } from "./bot-status-cache.ts";

/// Shared query options for the live bot status list of an instance.
/// Polled every 3 seconds and keyed so the overview and bots pages share
/// a single cache entry.
export function botStatusQueryOptions(instanceId: string) {
  return queryOptions({
    queryKey: ["bot-status", instanceId],
    structuralSharing: shareBotListData,
    queryFn: ({ signal }): Promise<BotListResponse> =>
      // oxlint-disable-next-line eslint/no-restricted-properties -- TanStack Query's queryFn must return a Promise, so the query runs its Effect here.
      appManagedRuntime.runPromise(
        Effect.suspend(() => {
          const transport = createTransport();
          return transport === null
            ? Effect.succeed(demoBotList)
            : createRpcClient(BotService, transport).getBotList(
                { instanceId },
                { signal },
              );
        }),
      ),
    refetchInterval: pollingInterval(3000),
  });
}

/// Reads the same cache entry through a supplied transport without polling.
/// The command menu uses this while it is open.
export function botStatusRpcQueryOptions(
  transport: Transport | null,
  instanceId: string,
) {
  // oxlint-disable-next-line tanstack-query/exhaustive-deps -- The session owns the transport and clears the cache on authentication changes. Both bot readers share this key.
  return queryOptions({
    queryKey: ["bot-status", instanceId],
    structuralSharing: shareBotListData,
    queryFn: ({ signal }): Promise<BotListResponse> =>
      // oxlint-disable-next-line eslint/no-restricted-properties -- TanStack Query's queryFn must return a Promise, so the query runs its Effect here.
      appManagedRuntime.runPromise(
        transport === null
          ? Effect.succeed(demoBotList)
          : createRpcClient(BotService, transport).getBotList(
              { instanceId },
              { signal },
            ),
      ),
  });
}
