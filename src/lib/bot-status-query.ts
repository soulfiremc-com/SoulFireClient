import { createRpcClient } from "@/lib/rpc";
import { runQueryEffect } from "@/lib/effect-query.ts";
import { fromSignedInServer } from "@/lib/web-rpc.ts";
import { pollingInterval } from "@/lib/polling-interval";
import { Effect } from "effect";
import type { Transport } from "@connectrpc/connect";
import { queryOptions } from "@tanstack/react-query";
import { demoBotList } from "@/demo-data.ts";
import { type BotListResponse, BotService } from "@/generated/soulfire/bot_pb";
import { shareBotListData } from "./bot-status-cache.ts";

/// Shared query options for the live bot status list of an instance.
/// Polled every 3 seconds and keyed so the overview and bots pages share
/// a single cache entry.
export function botStatusQueryOptions(instanceId: string) {
  return queryOptions({
    queryKey: ["bot-status", instanceId],
    structuralSharing: shareBotListData,
    queryFn: ({ signal }) =>
      runQueryEffect(
        fromSignedInServer(
          (transport) =>
            createRpcClient(BotService, transport).getBotList(
              { instanceId },
              { signal },
            ),
          (): BotListResponse => demoBotList,
        ),
        signal,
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
      runQueryEffect(
        transport === null
          ? Effect.succeed(demoBotList)
          : createRpcClient(BotService, transport).getBotList(
              { instanceId },
              { signal },
            ),
        signal,
      ),
  });
}
