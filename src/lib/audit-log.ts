import { utcMillis } from "@/lib/clock.ts";
import { DateTime, Option, Schema, Number as Num } from "effect";
import {
  type InstanceAuditLogResponse_AuditLogEntry,
  InstanceAuditLogResponse_AuditLogEntryType,
} from "@/generated/soulfire/instance_pb";
import { timestampToDate } from "@/lib/utils.tsx";

type AuditLogEntry = InstanceAuditLogResponse_AuditLogEntry;

export const AUDIT_LOG_TYPES = [
  "EXECUTE_COMMAND",
  "BOT_DESIRED_STATE_CHANGE",
  "BOT_RESTART",
  "PLUGIN_RPC",
] as const satisfies readonly (keyof typeof InstanceAuditLogResponse_AuditLogEntryType)[];

export type AuditLogTypeKey = (typeof AUDIT_LOG_TYPES)[number];

/// Returns the type name of an entry, or undefined for a type this client does not know.
export function auditLogTypeKey(
  type: InstanceAuditLogResponse_AuditLogEntryType,
): AuditLogTypeKey | undefined {
  return AUDIT_LOG_TYPES.find(
    (key) => InstanceAuditLogResponse_AuditLogEntryType[key] === type,
  );
}

const BotChangeData = Schema.Struct({
  state: Schema.optional(Schema.String),
  count: Schema.optional(Schema.Finite),
  botIds: Schema.String.pipe(Schema.Array, Schema.optional),
  truncated: Schema.optional(Schema.Boolean),
});

const PluginRpcData = Schema.Struct({
  pluginId: Schema.optional(Schema.String),
  service: Schema.optional(Schema.String),
  method: Schema.optional(Schema.String),
  botId: Schema.optional(Schema.String),
  taskId: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
});

const decodeBotChange = Schema.decodeUnknownOption(
  Schema.fromJsonString(BotChangeData),
);
const decodePluginRpc = Schema.decodeUnknownOption(
  Schema.fromJsonString(PluginRpcData),
);

/// The bot state that a desired state change asked for.
export type AuditLogBotState = "running" | "stopped" | "other";

export type AuditLogDetails =
  | { kind: "command"; command: string }
  | {
      kind: "bots";
      state: AuditLogBotState;
      count: number;
      botIds: readonly string[];
      truncated: boolean;
    }
  | {
      kind: "pluginRpc";
      pluginId: string;
      service: string;
      method: string;
      botId: string;
      taskId: string;
      status: string;
    }
  | { kind: "raw"; data: string };

function botState(state: string | undefined): AuditLogBotState {
  if (state === "BOT_DESIRED_STATE_RUNNING") return "running";
  if (state === "BOT_DESIRED_STATE_STOPPED") return "stopped";
  return "other";
}

/**
 * Reads the data field of an entry. The server stores command text as is and
 * the other types as JSON. Data that does not match stays raw text.
 */
export function parseAuditLogDetails(
  entry: Pick<AuditLogEntry, "type" | "data">,
): AuditLogDetails {
  const raw: AuditLogDetails = { kind: "raw", data: entry.data };
  switch (auditLogTypeKey(entry.type)) {
    case "EXECUTE_COMMAND": {
      return { kind: "command", command: entry.data };
    }
    case "BOT_DESIRED_STATE_CHANGE":
    case "BOT_RESTART": {
      const decoded = decodeBotChange(entry.data);
      if (Option.isNone(decoded)) return raw;
      const botIds = decoded.value.botIds ?? [];
      return {
        kind: "bots",
        state: botState(decoded.value.state),
        count: decoded.value.count ?? botIds.length,
        botIds,
        truncated: decoded.value.truncated ?? false,
      };
    }
    case "PLUGIN_RPC": {
      const decoded = decodePluginRpc(entry.data);
      if (Option.isNone(decoded)) return raw;
      return {
        kind: "pluginRpc",
        pluginId: decoded.value.pluginId ?? "",
        service: decoded.value.service ?? "",
        method: decoded.value.method ?? "",
        botId: decoded.value.botId ?? "",
        taskId: decoded.value.taskId ?? "",
        status: decoded.value.status ?? "",
      };
    }
    case undefined: {
      return raw;
    }
    default: {
      return raw;
    }
  }
}

/// The time of an entry in milliseconds. Entries without one sort last.
export function auditLogEntryTime(entry: Pick<AuditLogEntry, "timestamp">) {
  return entry.timestamp ? timestampToDate(entry.timestamp).getTime() : 0;
}

export interface AuditLogFilter {
  /// Matches the username or email, ignoring case.
  user: string;
  /// Empty means all types.
  types: readonly AuditLogTypeKey[];
  /// Calendar days. Both ends include the whole day.
  from: Date | null;
  to: Date | null;
}

const localZone = DateTime.zoneMakeLocal();
const localDateTime = (date: Date) =>
  DateTime.setZone(utcMillis(date.getTime()), localZone);

function startOfDay(date: Date) {
  return DateTime.toEpochMillis(
    localDateTime(date).pipe(DateTime.startOf("day")),
  );
}

function endOfDay(date: Date) {
  return DateTime.toEpochMillis(
    localDateTime(date).pipe(DateTime.endOf("day")),
  );
}

/// Keeps the entries that match the user search and the time range.
export function filterAuditLogByUserAndTime<
  T extends Pick<AuditLogEntry, "user" | "timestamp">,
>(entries: readonly T[], filter: Omit<AuditLogFilter, "types">): T[] {
  const search = filter.user.trim().toLowerCase();
  let [first, last] = [filter.from, filter.to];
  if (first && last && first > last) [first, last] = [last, first];
  const from = first ? startOfDay(first) : -Infinity;
  const to = last ? endOfDay(last) : Infinity;
  return entries.filter((entry) => {
    if (search !== "") {
      const username = entry.user?.username.toLowerCase() ?? "";
      const email = entry.user?.email.toLowerCase() ?? "";
      if (!username.includes(search) && !email.includes(search)) return false;
    }
    if (first === null && last === null) return true;
    const time = auditLogEntryTime(entry);
    return Num.between(time, { minimum: from, maximum: to });
  });
}

/// Keeps the entries of the selected types. No selected type keeps all.
export function filterAuditLogByType<T extends Pick<AuditLogEntry, "type">>(
  entries: readonly T[],
  types: readonly AuditLogTypeKey[],
): T[] {
  if (types.length === 0) return [...entries];
  return entries.filter((entry) => {
    const key = auditLogTypeKey(entry.type);
    return key !== undefined && types.includes(key);
  });
}

/// Counts entries per known type.
export function countAuditLogTypes(
  entries: readonly Pick<AuditLogEntry, "type">[],
): Record<AuditLogTypeKey, number> {
  const counts: Record<AuditLogTypeKey, number> = {
    EXECUTE_COMMAND: 0,
    BOT_DESIRED_STATE_CHANGE: 0,
    BOT_RESTART: 0,
    PLUGIN_RPC: 0,
  };
  for (const entry of entries) {
    const key = auditLogTypeKey(entry.type);
    if (key !== undefined) counts[key] += 1;
  }
  return counts;
}

export interface AuditLogDay<T> {
  /// Local calendar day as YYYY-MM-DD.
  key: string;
  /// Midnight of the day in local time.
  date: Date;
  entries: T[];
}

/// Formats a local calendar day as YYYY-MM-DD.
export function formatLocalDay(date: Date) {
  const parts = DateTime.toParts(localDateTime(date));
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${parts.year}-${month}-${day}`;
}

/// Reads YYYY-MM-DD as local midnight, unlike `new Date`, which reads it as UTC.
export function parseLocalDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return null;
  }
  const zoned = DateTime.makeZoned(
    {
      year,
      month,
      day,
      hour: 0,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    { timeZone: localZone, adjustForTimeZone: true },
  );
  if (Option.isNone(zoned)) return null;
  const date = DateTime.toDateUtc(zoned.value);
  return formatLocalDay(date) === value ? date : null;
}

/// Sorts entries newest first and groups them by local calendar day.
export function groupAuditLogByDay<T extends Pick<AuditLogEntry, "timestamp">>(
  entries: readonly T[],
): AuditLogDay<T>[] {
  const sorted = entries.toSorted(
    (a, b) => auditLogEntryTime(b) - auditLogEntryTime(a),
  );
  const days: AuditLogDay<T>[] = [];
  for (const entry of sorted) {
    const date = DateTime.toDateUtc(utcMillis(auditLogEntryTime(entry)));
    const key = formatLocalDay(date);
    const last = days.at(-1);
    if (last?.key === key) {
      last.entries.push(entry);
    } else {
      days.push({
        key,
        date: DateTime.toDateUtc(
          localDateTime(date).pipe(DateTime.startOf("day")),
        ),
        entries: [entry],
      });
    }
  }
  return days;
}

/// Whether a day is today, yesterday, or further away from now.
export function relativeDay(
  day: Date,
  now: Date,
): "today" | "yesterday" | "other" {
  const today = DateTime.startOf(localDateTime(now), "day");
  if (startOfDay(day) === DateTime.toEpochMillis(today)) return "today";
  const yesterday = DateTime.subtract(today, { days: 1 });
  if (startOfDay(day) === DateTime.toEpochMillis(yesterday)) {
    return "yesterday";
  }
  return "other";
}

/// The short data line under the sentence, or undefined when the sentence says it all.
export function auditLogSummary(details: AuditLogDetails): string | undefined {
  switch (details.kind) {
    case "command": {
      return details.command || undefined;
    }
    case "pluginRpc": {
      return (
        [details.pluginId, details.method].filter(Boolean).join(" · ") ||
        undefined
      );
    }
    case "bots": {
      return undefined;
    }
    case "raw": {
      return details.data || undefined;
    }
    default: {
      return details satisfies never;
    }
  }
}

/// The failed status of a plugin call. Plugin calls report a gRPC status, and
/// anything but OK means the call failed.
export function failedPluginCallStatus(
  details: AuditLogDetails,
): string | undefined {
  return details.kind === "pluginRpc" &&
    details.status !== "" &&
    details.status !== "OK"
    ? details.status
    : undefined;
}
