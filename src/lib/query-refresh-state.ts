import type { Query } from "@tanstack/react-query";
import { getConnectionErrorKind } from "@/lib/connection-errors";

export function hasFailedRefresh(query: Pick<Query, "isActive" | "state">) {
  return (
    query.isActive() &&
    query.state.data !== undefined &&
    (query.state.fetchFailureCount > 0 || query.state.status === "error")
  );
}

/**
 * Whether shown data is out of date because the server could not be reached.
 * The last error stays on the query while a later poll runs, so the state
 * does not flicker off between attempts.
 */
export function hasLostConnection(query: Pick<Query, "isActive" | "state">) {
  return (
    hasFailedRefresh(query) &&
    getConnectionErrorKind(
      query.state.fetchFailureReason ?? query.state.error,
    ) === "connection"
  );
}
