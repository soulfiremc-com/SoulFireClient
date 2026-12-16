import { matchQuery, type QueryClient } from "@tanstack/react-query";
import { DateTime, Option } from "effect";
import {
  BotConnectionPhase,
  type BotListEntry,
  type BotListResponse,
} from "@/generated/soulfire/bot_pb";
import { parseJson, encodeJson } from "@/lib/json.ts";

export const SUPPORT_REMINDER_KEY = "sf-support-reminder-v1";
const LEGACY_DISMISSED_KEY = "sf-support-dismissed-at";
const DAY_MS = 24 * 60 * 60 * 1000;

interface ReminderState {
  firstUsedAt: number | null;
  activeDays: string[];
  hasSpawnedBot: boolean;
  lastShownAt: number | null;
  disabled: "never" | "supporter" | null;
}

function emptyState(): ReminderState {
  return {
    firstUsedAt: null,
    activeDays: [],
    hasSpawnedBot: false,
    lastShownAt: null,
    disabled: null,
  };
}

function isTimestamp(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" && Number.isFinite(value) && value > 0)
  );
}

function readState(storage: Storage | undefined): ReminderState {
  return Option.getOrElse(
    Option.liftThrowable(() => {
      const saved = Option.getOrNull(
        parseJson(storage?.getItem(SUPPORT_REMINDER_KEY) ?? "null"),
      );
      if (saved && typeof saved === "object") {
        const state = saved as Partial<ReminderState>;
        if (
          isTimestamp(state.firstUsedAt) &&
          isTimestamp(state.lastShownAt) &&
          Array.isArray(state.activeDays) &&
          state.activeDays.length <= 3 &&
          state.activeDays.every(
            (day) =>
              typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(day),
          ) &&
          typeof state.hasSpawnedBot === "boolean" &&
          (state.disabled === null ||
            state.disabled === "never" ||
            state.disabled === "supporter")
        ) {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the stored reminder state is validated field by field above
          return {
            ...state,
            activeDays: [...new Set(state.activeDays)],
          } as ReminderState;
        }
      }
      // Keep an old dismissal's cooldown without treating it as proof of use.
      const dismissedAt = Number(storage?.getItem(LEGACY_DISMISSED_KEY));
      if (Number.isFinite(dismissedAt) && dismissedAt > 0) {
        return { ...emptyState(), lastShownAt: dismissedAt };
      }
      return emptyState();
    })(),
    emptyState,
  );
}

function sameState(a: ReminderState, b: ReminderState) {
  return (
    a.firstUsedAt === b.firstUsedAt &&
    a.hasSpawnedBot === b.hasSpawnedBot &&
    a.lastShownAt === b.lastShownAt &&
    a.disabled === b.disabled &&
    a.activeDays.length === b.activeDays.length &&
    a.activeDays.every((day, index) => day === b.activeDays[index])
  );
}

// A month without the same day ends the period on its last day.
function sixMonthsAfter(timestamp: number) {
  return DateTime.makeUnsafe(timestamp).pipe(
    DateTime.add({ months: 6 }),
    DateTime.toEpochMillis,
  );
}

/** The calendar day of a timestamp in the local time zone, as YYYY-MM-DD. */
function localDay(timestamp: number) {
  return DateTime.formatIsoDate(
    DateTime.makeZonedUnsafe(timestamp, {
      timeZone: DateTime.zoneMakeLocal(),
    }),
  );
}

export function createSupportReminder({
  storage,
  now = () => DateTime.toEpochMillis(DateTime.nowUnsafe()),
}: {
  storage?: Storage | undefined;
  now?: () => number;
} = {}) {
  let state = readState(storage);
  const listeners = new Set<() => void>();

  function update(next: ReminderState) {
    if (sameState(state, next)) return;
    state = next;
    Option.liftThrowable(() => {
      const text = encodeJson(state);
      if (Option.isSome(text))
        storage?.setItem(SUPPORT_REMINDER_KEY, text.value);
    })();
    for (const listener of listeners) {
      listener();
    }
  }

  function synchronize() {
    if (!storage) return;
    const saved = readState(storage);
    if (sameState(state, saved)) return;
    state = saved;
    for (const listener of listeners) {
      listener();
    }
  }

  function recordUse() {
    if (state.disabled) return;
    const timestamp = now();
    const day = localDay(timestamp);
    update({
      ...state,
      firstUsedAt: state.firstUsedAt ?? timestamp,
      activeDays: [...new Set([...state.activeDays, day])].slice(0, 3),
    });
  }

  function observeBots(
    bots: readonly Pick<BotListEntry, "isOnline" | "connectionPhase">[],
  ) {
    if (state.disabled || state.hasSpawnedBot) return;
    if (
      bots.some(
        (bot) =>
          bot.isOnline && bot.connectionPhase === BotConnectionPhase.SPAWNED,
      )
    ) {
      update({ ...state, hasSpawnedBot: true });
    }
  }

  function isEligible() {
    const timestamp = now();
    return (
      !state.disabled &&
      state.firstUsedAt !== null &&
      timestamp - state.firstUsedAt >= 14 * DAY_MS &&
      state.activeDays.length >= 3 &&
      state.hasSpawnedBot &&
      (state.lastShownAt === null ||
        timestamp >= sixMonthsAfter(state.lastShownAt))
    );
  }

  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    synchronize,
    recordUse,
    observeBots,
    isEligible,
    markShown() {
      // Another tab may have shown or disabled the reminder since this visit began.
      synchronize();
      if (!isEligible()) return false;
      update({ ...state, lastShownAt: now() });
      return true;
    },
    dismiss(reason: "later" | "never" | "supporter") {
      synchronize();
      update({
        ...state,
        lastShownAt: now(),
        disabled: reason === "later" ? state.disabled : reason,
      });
    },
  };
}

export type SupportReminderController = ReturnType<
  typeof createSupportReminder
>;

export function watchSupportReminderBots(
  client: QueryClient,
  reminder: SupportReminderController,
) {
  // Ignore cached fleets, including demo data left over from a previous session.
  return client.getQueryCache().subscribe((event) => {
    if (
      event.type === "updated" &&
      event.action.type === "success" &&
      matchQuery({ queryKey: ["bot-status"] }, event.query)
    ) {
      reminder.observeBots(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the bot-status query always stores a BotListResponse
        (event.query.state.data as BotListResponse | undefined)?.bots ?? [],
      );
    }
  });
}
