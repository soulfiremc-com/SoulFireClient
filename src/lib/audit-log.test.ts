import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import {
  InstanceAuditLogResponse_AuditLogEntrySchema,
  InstanceAuditLogResponse_AuditLogEntryType as Type,
} from "@/generated/soulfire/instance_pb";
import {
  countAuditLogTypes,
  filterAuditLogByType,
  filterAuditLogByUserAndTime,
  formatLocalDay,
  groupAuditLogByDay,
  parseAuditLogDetails,
  parseLocalDay,
  relativeDay,
} from "./audit-log.ts";

function entry(
  id: string,
  time: Date,
  options: { type?: Type; user?: string; data?: string } = {},
) {
  const username = options.user ?? "root";
  return create(InstanceAuditLogResponse_AuditLogEntrySchema, {
    id,
    user: { id: username, username, email: `${username}@example.com` },
    type: options.type ?? Type.EXECUTE_COMMAND,
    timestamp: timestampFromMs(time.getTime()),
    data: options.data ?? "",
  });
}

test("groups entries by local day, newest first", () => {
  const days = groupAuditLogByDay([
    entry("a", new Date(2026, 10, 27, 9, 0)),
    entry("b", new Date(2026, 10, 29, 8, 0)),
    entry("c", new Date(2026, 10, 29, 23, 59)),
    entry("d", new Date(2026, 10, 29, 0, 0)),
  ]);

  assert.deepEqual(
    days.map((day) => [day.key, day.entries.map((item) => item.id)]),
    [
      ["2026-11-29", ["c", "b", "d"]],
      ["2026-11-27", ["a"]],
    ],
  );
  assert.equal(days[0]?.date.getTime(), new Date(2026, 10, 29).getTime());
});

test("names today and yesterday relative to now", () => {
  const now = new Date(2026, 10, 29, 0, 30);
  assert.equal(relativeDay(new Date(2026, 10, 29), now), "today");
  assert.equal(relativeDay(new Date(2026, 10, 28), now), "yesterday");
  assert.equal(relativeDay(new Date(2026, 10, 27), now), "other");
  // Across a month boundary.
  assert.equal(
    relativeDay(new Date(2026, 10, 30), new Date(2026, 11, 1, 12)),
    "yesterday",
  );
});

test("filters by username or email, ignoring case", () => {
  const entries = [
    entry("a", new Date(2026, 10, 29), { user: "Root" }),
    entry("b", new Date(2026, 10, 29), { user: "steve" }),
  ];
  const all = { from: null, to: null };

  assert.deepEqual(
    filterAuditLogByUserAndTime(entries, { ...all, user: "ROO" }).map(
      (item) => item.id,
    ),
    ["a"],
  );
  assert.deepEqual(
    filterAuditLogByUserAndTime(entries, {
      ...all,
      user: "steve@example",
    }).map((item) => item.id),
    ["b"],
  );
  assert.equal(
    filterAuditLogByUserAndTime(entries, { ...all, user: "  " }).length,
    2,
  );
});

test("time range includes both whole days, in either order", () => {
  const entries = [
    entry("before", new Date(2026, 10, 26, 23, 59)),
    entry("start", new Date(2026, 10, 27, 0, 0)),
    entry("end", new Date(2026, 10, 28, 23, 59)),
    entry("after", new Date(2026, 10, 29, 0, 0)),
  ];
  const ids = (from: Date, to: Date) =>
    filterAuditLogByUserAndTime(entries, { user: "", from, to }).map(
      (item) => item.id,
    );

  assert.deepEqual(ids(new Date(2026, 10, 27), new Date(2026, 10, 28)), [
    "start",
    "end",
  ]);
  assert.deepEqual(ids(new Date(2026, 10, 28), new Date(2026, 10, 27)), [
    "start",
    "end",
  ]);
  assert.deepEqual(
    filterAuditLogByUserAndTime(entries, {
      user: "",
      from: new Date(2026, 10, 28),
      to: null,
    }).map((item) => item.id),
    ["end", "after"],
  );
});

test("filters and counts by type", () => {
  const day = new Date(2026, 10, 29);
  const entries = [
    entry("a", day, { type: Type.EXECUTE_COMMAND }),
    entry("b", day, { type: Type.BOT_RESTART }),
    entry("c", day, { type: Type.EXECUTE_COMMAND }),
  ];

  assert.deepEqual(
    filterAuditLogByType(entries, ["BOT_RESTART"]).map((item) => item.id),
    ["b"],
  );
  assert.equal(filterAuditLogByType(entries, []).length, 3);
  assert.deepEqual(countAuditLogTypes(entries), {
    EXECUTE_COMMAND: 2,
    BOT_DESIRED_STATE_CHANGE: 0,
    BOT_RESTART: 1,
    PLUGIN_RPC: 0,
  });
});

test("reads the server's data formats", () => {
  assert.deepEqual(
    parseAuditLogDetails({ type: Type.EXECUTE_COMMAND, data: "say hi" }),
    { kind: "command", command: "say hi" },
  );
  assert.deepEqual(
    parseAuditLogDetails({
      type: Type.BOT_DESIRED_STATE_CHANGE,
      data: JSON.stringify({
        state: "BOT_DESIRED_STATE_STOPPED",
        count: 120,
        botIds: ["x", "y"],
        truncated: true,
      }),
    }),
    {
      kind: "bots",
      state: "stopped",
      count: 120,
      botIds: ["x", "y"],
      truncated: true,
    },
  );
  assert.deepEqual(
    parseAuditLogDetails({
      type: Type.PLUGIN_RPC,
      data: JSON.stringify({
        pluginId: "chat-logger",
        service: "a.B",
        method: "Get",
        botId: "",
        taskId: "",
        status: "OK",
      }),
    }),
    {
      kind: "pluginRpc",
      pluginId: "chat-logger",
      service: "a.B",
      method: "Get",
      botId: "",
      taskId: "",
      status: "OK",
    },
  );
  // Data in an older or unknown format stays readable as raw text.
  assert.deepEqual(
    parseAuditLogDetails({ type: Type.BOT_RESTART, data: "3 bots" }),
    { kind: "raw", data: "3 bots" },
  );
});

test("reads and writes URL days in local time", () => {
  const day = parseLocalDay("2026-03-09");
  assert.equal(day?.getTime(), new Date(2026, 2, 9).getTime());
  assert.equal(formatLocalDay(new Date(2026, 2, 9, 23, 30)), "2026-03-09");
  assert.equal(parseLocalDay("2026-02-30"), null);
  assert.equal(parseLocalDay("yesterday"), null);
});
