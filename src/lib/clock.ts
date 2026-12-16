import { readClockMillis } from "./runtime.ts";
import { DateTime } from "effect";

/** The current time in epoch milliseconds, for UI timestamps and durations. */
export const nowMillis = readClockMillis;

/** The current time as a Date, for components that take one. */
export const nowDate = () => millisToDate(nowMillis());

const epoch = DateTime.fromEpochSeconds(0);

/** Preserves millisecond precision for numeric epoch values. */
export const utcMillis = (millis: number) =>
  DateTime.mapEpochMillis(epoch, () => millis);

/** A Date for epoch milliseconds. */
export const millisToDate = (millis: number) =>
  DateTime.toDateUtc(utcMillis(millis));

/** The ISO 8601 text of epoch milliseconds, for `<time dateTime>`. */
export const millisToIso = (millis: number) =>
  DateTime.formatIso(utcMillis(millis));
