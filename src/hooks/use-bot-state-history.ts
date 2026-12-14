import { useEffect, useSyncExternalStore } from "react";
import type { BotListEntry } from "@/generated/soulfire/bot_pb";
import {
  advanceBotHistory,
  type BotStateHistory,
  EMPTY_BOT_HISTORY,
} from "@/lib/bot-state-history.ts";
import { nowMillis } from "@/lib/clock.ts";

// Kept per project for the whole app session, so leaving the overview and
// coming back keeps the state changes seen so far.
const histories = new Map<string, BotStateHistory>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Records each new status list and returns the history of state changes. */
export function useBotStateHistory(
  instanceId: string,
  bots: readonly BotListEntry[] | undefined,
): BotStateHistory {
  useEffect(() => {
    if (bots === undefined) return;
    histories.set(
      instanceId,
      advanceBotHistory(
        histories.get(instanceId) ?? EMPTY_BOT_HISTORY,
        bots,
        nowMillis(),
      ),
    );
    for (const listener of listeners) listener();
  }, [instanceId, bots]);
  return useSyncExternalStore(
    subscribe,
    () => histories.get(instanceId) ?? EMPTY_BOT_HISTORY,
  );
}
