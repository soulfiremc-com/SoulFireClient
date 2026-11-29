import type { QueryState } from "@tanstack/react-query";

/** The longest wait between polls while a query keeps failing. */
export const MAX_POLL_INTERVAL_MS = 30_000;

type PollState = Pick<
  QueryState,
  "status" | "dataUpdatedAt" | "errorUpdatedAt" | "errorUpdateCount"
>;

/**
 * Returns the wait before the next poll. A query that succeeds polls every
 * `intervalMs`. A query that fails, for example because the server stopped or
 * timed out, waits as long as the outage has lasted, up to 30 seconds. The
 * wait roughly doubles with each failed poll.
 */
export function getPollDelay(intervalMs: number, state: PollState) {
  if (state.status !== "error") return intervalMs;
  const outageMs =
    state.dataUpdatedAt > 0
      ? state.errorUpdatedAt - state.dataUpdatedAt
      : state.errorUpdateCount * intervalMs;
  return Math.min(MAX_POLL_INTERVAL_MS, Math.max(intervalMs, outageMs));
}

/** A `refetchInterval` that backs off while the query fails. */
export function pollingInterval(intervalMs: number) {
  return (query: { state: PollState }) => getPollDelay(intervalMs, query.state);
}
