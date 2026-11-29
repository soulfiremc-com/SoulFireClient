import { type Query, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { hasFailedRefresh, hasLostConnection } from "@/lib/query-refresh-state";

function useSomeQuery(predicate: (query: Query) => boolean) {
  const queryCache = useQueryClient().getQueryCache();
  const subscribe = useCallback(
    (onChange: () => void) => queryCache.subscribe(onChange),
    [queryCache],
  );
  const getSnapshot = useCallback(
    () => queryCache.getAll().some((query) => predicate(query)),
    [queryCache, predicate],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function useQueryRefreshFailures() {
  return useSomeQuery(hasFailedRefresh);
}

export function useQueryConnectionLost() {
  return useSomeQuery(hasLostConnection);
}
