import { DateTime } from "effect";

/** The current time in epoch milliseconds, for UI timestamps and durations. */
export const nowMillis = () => DateTime.toEpochMillis(DateTime.nowUnsafe());

/** The current time as a Date, for components that take one. */
export const nowDate = () => DateTime.toDateUtc(DateTime.nowUnsafe());

/** A Date for epoch milliseconds. */
export const millisToDate = (millis: number) =>
  DateTime.toDateUtc(DateTime.makeUnsafe(millis));

/** The ISO 8601 text of epoch milliseconds, for `<time dateTime>`. */
export const millisToIso = (millis: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(millis));
