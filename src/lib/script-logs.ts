import { createRpcClient } from "@/lib/rpc";
import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Transport } from "@connectrpc/connect";
import { Atom } from "effect/reactivity";
import { nowDate } from "@/lib/clock";
import { terminalLogText } from "@/lib/terminal-interactions";
import type { LogEntry } from "@/components/script-editor/types";
import { LogScopeSchema, LogsService } from "@/generated/soulfire/logs_pb";
import {
  emptyTerminalLogState,
  followTerminalLogs,
} from "@/stores/terminal-log-store";

export function scriptLogLevel(level: string | undefined): LogEntry["level"] {
  switch (level?.toLowerCase()) {
    case "warn":
    case "warning": {
      return "warn";
    }
    case "error":
    case "fatal": {
      return "error";
    }
    case "debug":
    case "trace": {
      return "debug";
    }
    case undefined:
    default: {
      return "info";
    }
  }
}

export function mergeExecutionLogs(previous: LogEntry[], incoming: LogEntry[]) {
  const entries = new Map(previous.map((entry) => [entry.id, entry]));
  let changed = entries.size !== previous.length;
  for (const entry of incoming) {
    if (!entries.has(entry.id)) {
      entries.set(entry.id, entry);
      changed = true;
    }
  }
  if (!changed) return previous;
  return [...entries.values()]
    .toSorted((a, b) => a.timestamp.getTime() - b.timestamp.getTime())
    .slice(-500);
}

const idleScriptLogsAtom = Atom.make(undefined);

/**
 * Sends new log entries of a script to `onLogs` while the atom is mounted.
 * Unmounting stops the log stream. Without a transport the atom does nothing.
 */
export function scriptLogsAtom(
  transport: Transport | null,
  instanceId: string,
  scriptId: string,
  onLogs: (entries: LogEntry[]) => void,
): Atom.Atom<unknown> {
  if (!transport) return idleScriptLogsAtom;
  let state = emptyTerminalLogState;
  return Atom.make(
    followTerminalLogs(
      createRpcClient(LogsService, transport),
      create(LogScopeSchema, {
        scope: { case: "instanceScript", value: { instanceId, scriptId } },
      }),
      (f) => {
        const previous = state.entries;
        state = f(state);
        if (state.entries === previous) return;
        const seen = new Set(previous.map((entry) => entry.id));
        const incoming = state.entries.filter((entry) => !seen.has(entry.id));
        if (incoming.length === 0) return;
        onLogs(
          incoming.map((entry) => ({
            id: entry.id,
            timestamp: entry.timestamp
              ? timestampDate(entry.timestamp)
              : nowDate(),
            level: scriptLogLevel(entry.level),
            nodeId: null,
            // Preserve metadata only with the original independent provenance flags.
            // Frontend events and untrusted script output remain inert text.
            personal: entry.personal,
            terminalInteractions: entry.terminalInteractions === true,
            message:
              entry.personal && entry.terminalInteractions
                ? entry.message
                : terminalLogText(entry.message, false),
          })),
        );
      },
    ),
  );
}
