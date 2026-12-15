import assert from "node:assert/strict";
import { test } from "node:test";
import { dateAt, invalidDate, localDate } from "@/tests/local-date";

const wallClock = (date: Date) => [
  date.getFullYear(),
  date.getMonth() + 1,
  date.getDate(),
  date.getHours(),
  date.getMinutes(),
  date.getSeconds(),
  date.getMilliseconds(),
];

test("localDate reads its parts as local wall-clock time", () => {
  assert.deepEqual(
    wallClock(localDate(2026, 3, 9, 23, 30, 15, 250)),
    [2026, 3, 9, 23, 30, 15, 250],
  );
  assert.deepEqual(wallClock(localDate(2026, 1, 5)), [2026, 1, 5, 0, 0, 0, 0]);
});

test("localDate carries values past their range into the next unit", () => {
  assert.deepEqual(
    wallClock(localDate(2026, 10, 32)),
    [2026, 11, 1, 0, 0, 0, 0],
  );
  assert.deepEqual(
    wallClock(localDate(2026, 12, 31, 24)),
    [2027, 1, 1, 0, 0, 0, 0],
  );
});

test("dateAt keeps the epoch time", () => {
  assert.equal(dateAt(1_234_567).getTime(), 1_234_567);
});

test("invalidDate has no time", () => {
  assert.ok(Number.isNaN(invalidDate().getTime()));
});
