import type { BotListEntry } from "@/generated/soulfire/bot_pb";
import { type BotDisplayState, getBotDisplayState } from "./bot-fleet.ts";

/** How far back the fleet timeline reaches, matching the server's metrics. */
export const BOT_HISTORY_WINDOW_MS = 30 * 60 * 1000;

/** One stretch of time in which a bot kept the same display state. */
export interface BotStateSegment {
  readonly state: BotDisplayState;
  readonly start: number;
  /** Null while the bot is still in this state. */
  readonly end: number | null;
  readonly error?: string | undefined;
}

export interface BotStateHistory {
  /** Segments per bot, oldest first. */
  readonly bots: ReadonlyMap<string, readonly BotStateSegment[]>;
  /** When the last status list was recorded. Open segments end here. */
  readonly now: number;
}

export const EMPTY_BOT_HISTORY: BotStateHistory = { bots: new Map(), now: 0 };

type HistoryFields = Pick<
  BotListEntry,
  "profileId" | "isOnline" | "status" | "connectionPhase"
>;

function updatedAtMs(bot: HistoryFields): number | undefined {
  const updatedAt = bot.status?.updatedAt;
  if (!updatedAt) return undefined;
  return Number(updatedAt.seconds) * 1000 + updatedAt.nanos / 1e6;
}

/**
 * Adds one status list to the history. The server reports only the current
 * state, so earlier segments come from lists recorded while the app runs.
 * A new state starts at the server's `updatedAt` when that time fits after
 * the previous segment, and at `now` otherwise. Segments that ended before
 * the window are dropped, and so are bots that are no longer listed.
 */
export function advanceBotHistory(
  history: BotStateHistory,
  bots: readonly HistoryFields[],
  now: number,
  windowMs: number = BOT_HISTORY_WINDOW_MS,
): BotStateHistory {
  const windowStart = now - windowMs;
  const next = new Map<string, readonly BotStateSegment[]>();
  for (const bot of bots) {
    const state = getBotDisplayState(bot);
    const error =
      state === "failed" || state === "retrying"
        ? bot.status?.lastError?.trim() || undefined
        : undefined;
    const previous = history.bots.get(bot.profileId) ?? [];
    const last = previous.at(-1);
    let segments: BotStateSegment[];
    if (last?.state === state) {
      segments =
        last.error === error
          ? [...previous]
          : [...previous.slice(0, -1), { ...last, error }];
    } else {
      const earliest = last?.start ?? windowStart;
      const changedAt = updatedAtMs(bot);
      const start =
        changedAt !== undefined && changedAt > earliest && changedAt <= now
          ? changedAt
          : last
            ? now
            : windowStart;
      segments = last
        ? [
            ...previous.slice(0, -1),
            { ...last, end: start },
            { state, start, end: null, error },
          ]
        : [{ state, start, end: null, error }];
    }
    next.set(
      bot.profileId,
      segments.filter(
        (segment) => segment.end === null || segment.end > windowStart,
      ),
    );
  }
  return { bots: next, now };
}
