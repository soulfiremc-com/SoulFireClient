import { create } from "@bufbuild/protobuf";
import { pollingInterval } from "@/lib/polling-interval";
import { ConnectError, type Transport } from "@connectrpc/connect";
import { queryOptions } from "@tanstack/react-query";
import { Effect } from "effect";
import { toast } from "sonner";
import { demoBotInfo } from "@/demo-data.ts";
import {
  type BotGetDialogResponse,
  BotGetDialogResponseSchema,
  type BotInfoResponse,
  type BotInventoryStateResponse,
  BotService,
} from "@/generated/soulfire/bot_pb";
import { isBotNotReadyError, withoutLiveState } from "@/lib/bot-availability";
import { toastError as sharedToastError } from "@/lib/error-toast.ts";
import { createRpcClient } from "@/lib/rpc";
import { appManagedRuntime } from "@/lib/runtime.ts";
import { createTransport } from "@/lib/web-rpc.ts";

/**
 * Runs a bot query on the signed-in server, or returns the demo value in demo
 * mode. A bot that is not in a world yet answers with `notReady`. This is the
 * TanStack Query boundary, so the effect runs here.
 */
function runBotQuery<A>(
  request: (transport: Transport) => Effect.Effect<A, ConnectError>,
  demo: () => A,
  notReady: () => A,
  signal: AbortSignal,
): Promise<A> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- runBotQuery is the TanStack Query queryFn boundary, which must return a Promise.
  return appManagedRuntime.runPromise(
    Effect.suspend(() => {
      const transport = createTransport();
      return transport === null ? Effect.sync(demo) : request(transport);
    }).pipe(Effect.catchIf(isBotNotReadyError, () => Effect.sync(notReady))),
    { signal },
  );
}

export function botInfoQueryOptions(instanceId: string, botId: string) {
  return queryOptions({
    queryKey: ["bot-info", instanceId, botId],
    queryFn: ({ client, queryKey, signal }): Promise<BotInfoResponse> =>
      runBotQuery(
        (transport) =>
          createRpcClient(BotService, transport).getBotInfo({
            instanceId,
            botId,
          }),
        () => demoBotInfo,
        // A bot that is joining or leaving has no world yet. Show it as not
        // connected, so the page does not open its error screen.
        () => withoutLiveState(client.getQueryData<BotInfoResponse>(queryKey)),
        signal,
      ),
    refetchInterval: pollingInterval(1000),
  });
}

// The online state stays out of these keys. A bot that connects or disconnects
// keeps its cached state, so panels neither suspend nor lose drafts. The server
// answers an offline bot with FAILED_PRECONDITION, which reads as "no state".

/** Inventory and open container. Callers poll it only while the bot is online. */
export function inventoryStateQueryOptions(instanceId: string, botId: string) {
  return queryOptions({
    queryKey: ["inventory-state", instanceId, botId],
    queryFn: ({ signal }): Promise<BotInventoryStateResponse | null> =>
      runBotQuery<BotInventoryStateResponse | null>(
        (transport) =>
          createRpcClient(BotService, transport).getInventoryState({
            instanceId,
            botId,
          }),
        () => null,
        // The bot can go offline or leave its world between status polls.
        () => null,
        signal,
      ),
  });
}

/** The server dialog on screen. Callers poll it only while the bot is online. */
export function botDialogQueryOptions(instanceId: string, botId: string) {
  return queryOptions({
    queryKey: ["bot-dialog", instanceId, botId],
    queryFn: ({ signal }): Promise<BotGetDialogResponse> =>
      runBotQuery(
        (transport) =>
          createRpcClient(BotService, transport).getDialog({
            instanceId,
            botId,
          }),
        () => create(BotGetDialogResponseSchema),
        () => create(BotGetDialogResponseSchema),
        signal,
      ),
  });
}

/**
 * Shows a failed bot action. Connection and permission errors get the shared
 * hints. A rejected action shows the server's reason from its response.
 */
export function toastError(
  title: string,
  error: Error,
  options?: { id?: string | number },
) {
  if (error instanceof ConnectError) {
    sharedToastError(title, error, options);
    return;
  }
  toast.error(title, { ...options, description: error.message || undefined });
}
