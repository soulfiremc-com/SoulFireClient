import { runAppPromise } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { Effect } from "effect";
import {
  type QueryClient,
  queryOptions,
  useQuery,
} from "@tanstack/react-query";
import type { DesktopIntegratedServerDiagnostics } from "@/lib/desktop-api";
import { desktop, isDesktopApp } from "@/lib/desktop";
import {
  lastIntegratedLogId,
  mergeIntegratedDiagnostics,
} from "@/lib/integrated-diagnostics";

const queryKey = ["integrated-server-diagnostics"];

export const integratedDiagnosticsQueryOptions = queryOptions({
  queryKey,
  // Poll only new log lines. The full buffer can be about 1 MB.
  queryFn: ({ client }) => {
    const previous =
      client.getQueryData<DesktopIntegratedServerDiagnostics>(queryKey);
    return runAppPromise(
      externalCall(() =>
        desktop.integratedServer.getDiagnostics(lastIntegratedLogId(previous)),
      ).pipe(
        Effect.mapBoth({
          onSuccess: (next) => mergeIntegratedDiagnostics(previous, next),
          onFailure: (failure) =>
            failure.cause instanceof Error ? failure.cause : failure,
        }),
      ),
    );
  },
  staleTime: 0,
  retry: false,
  enabled: isDesktopApp(),
});

export function useIntegratedDiagnostics() {
  return useQuery({
    ...integratedDiagnosticsQueryOptions,
    refetchInterval: 1000,
  });
}

/** The latest polled diagnostics, without waiting for the server. */
export function readCachedIntegratedDiagnostics(queryClient: QueryClient) {
  return queryClient.getQueryData<DesktopIntegratedServerDiagnostics>(
    integratedDiagnosticsQueryOptions.queryKey,
  );
}

/** Reads the newest output, so a failure category sees the final crash. */
export function fetchIntegratedDiagnostics(queryClient: QueryClient) {
  return runAppPromise(
    externalCall(() =>
      queryClient.fetchQuery(integratedDiagnosticsQueryOptions),
    ).pipe(
      Effect.catch(() =>
        Effect.sync(() => readCachedIntegratedDiagnostics(queryClient)),
      ),
    ),
  );
}
