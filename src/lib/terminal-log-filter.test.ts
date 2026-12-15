import assert from "node:assert/strict";
import { test } from "node:test";
import { DateTime } from "effect";
import { toTerminalLine, type TerminalLine } from "@/stores/terminal-log-store";
import {
  countTerminalLevels,
  filterTerminalLines,
  terminalLinesToText,
} from "./terminal-log-filter";

function line(
  id: string,
  message: string,
  extra: Partial<TerminalLine> = {},
): TerminalLine {
  return { ...toTerminalLine({ id, message, personal: false }), ...extra };
}

const lines = [
  line("1", "Server started", { level: "INFO", loggerName: "Boot" }),
  line("2", "\u001B[33mSlow tick\u001B[0m", { level: "warn" }),
  line("3", "Bot kicked", { level: "ERROR", botAccountName: "Steve" }),
  line("4", "Joined", { level: "INFO", instanceName: "Lobby" }),
  line("5", "Custom", { level: "AUDIT" }),
  line("6", "Notice without a level"),
];

function ids(query: string, level?: string) {
  return filterTerminalLines(lines, { query, level }).map((entry) => entry.id);
}

test("counts only the levels that occur, most severe first", () => {
  assert.deepEqual(countTerminalLevels(lines), [
    { level: "ERROR", count: 1 },
    { level: "WARN", count: 1 },
    { level: "INFO", count: 2 },
    { level: "AUDIT", count: 1 },
  ]);
  assert.deepEqual(countTerminalLevels([line("1", "plain")]), []);
});

test("level filter ignores case and drops lines without a level", () => {
  assert.deepEqual(
    filterTerminalLines(lines, { query: "", level: "WARN" }).map(
      (entry) => entry.id,
    ),
    ["2"],
  );
});

test("search ignores case and colors and matches source labels", () => {
  assert.deepEqual(ids("slow TICK"), ["2"]);
  assert.deepEqual(ids("steve"), ["3"]);
  assert.deepEqual(ids("lobby"), ["4"]);
  assert.deepEqual(ids("boot"), ["1"]);
  assert.deepEqual(ids("joined", "ERROR"), []);
  assert.deepEqual(ids("[33m"), []);
});

test("an empty filter returns the same list", () => {
  assert.equal(filterTerminalLines(lines, { query: "  " }), lines);
});

test("download text has one plain line per entry", () => {
  const timestamp = {
    $typeName: "google.protobuf.Timestamp" as const,
    seconds: 0n,
    nanos: 0,
  };
  const time = DateTime.toDateUtc(DateTime.makeUnsafe(0)).toLocaleTimeString(
    "en-US",
    {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    },
  );
  assert.equal(
    terminalLinesToText(
      [
        line("1", "\u001B[31mFailed\u001B[0m\n", { level: "ERROR", timestamp }),
        line("2", "plain"),
      ],
      "en-US",
    ),
    `${time} ERROR Failed\nplain\n`,
  );
  assert.equal(terminalLinesToText([]), "");
});
