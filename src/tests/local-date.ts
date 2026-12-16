import { millisToDate } from "@/lib/clock.ts";
import { DateTime, Option } from "effect";

const localZone = DateTime.zoneMakeLocal();

/**
 * A Date at a wall-clock time in the local time zone, for code under test that
 * takes a `Date`. It works like `new Date(year, monthIndex, …)`, but months
 * count from 1, and values past their range carry over in the same way.
 */
export function localDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
): Date {
  const result = DateTime.makeZoned(
    { year, month, day, hour, minute, second, millisecond },
    { timeZone: localZone, adjustForTimeZone: true },
  );
  return Option.isSome(result)
    ? DateTime.toDateUtc(result.value)
    : invalidDate();
}

/** A Date at an epoch time in milliseconds. */
export function dateAt(epochMillis: number): Date {
  return millisToDate(epochMillis);
}

/**
 * A Date whose time is NaN, such as a value parsed from invalid text.
 * `DateTime` cannot hold such a value, so the Date is made valid first.
 */
export function invalidDate(): Date {
  const date = dateAt(0);
  date.setTime(Number.NaN);
  return date;
}
