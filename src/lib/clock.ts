import { DateTime } from "effect";

/** The current time in epoch milliseconds, for UI timestamps and durations. */
export const nowMillis = () => DateTime.toEpochMillis(DateTime.nowUnsafe());
