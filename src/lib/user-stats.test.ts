import assert from "node:assert/strict";
import { test } from "node:test";
import { DateTime } from "effect";
import { summarizeUsers } from "./user-stats.ts";

const date = (iso: string) => DateTime.toDateUtc(DateTime.makeUnsafe(iso));
const now = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-29T12:00:00Z"));

test("user stats count roles and users created in the last 30 days", () => {
  assert.deepEqual(
    summarizeUsers(
      [
        { admin: true, createdAt: date("2025-01-01T00:00:00Z") },
        { admin: false, createdAt: date("2026-11-20T00:00:00Z") },
        // Exactly 30 days old still counts as recent.
        { admin: false, createdAt: date("2026-10-30T12:00:00Z") },
        { admin: false, createdAt: date("2026-10-30T11:59:59Z") },
        { admin: true, createdAt: undefined },
      ],
      now,
    ),
    { total: 5, admins: 2, users: 3, recent: 2 },
  );
});

test("user stats are zero without users", () => {
  assert.deepEqual(summarizeUsers([], now), {
    total: 0,
    admins: 0,
    users: 0,
    recent: 0,
  });
});
