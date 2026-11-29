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
  queryFn: async ({ client }) => {
    const previous =
      client.getQueryData<DesktopIntegratedServerDiagnostics>(queryKey);
    return mergeIntegratedDiagnostics(
      previous,
      await desktop.integratedServer.getDiagnostics(
        lastIntegratedLogId(previous),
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
export async function fetchIntegratedDiagnostics(queryClient: QueryClient) {
  try {
    return await queryClient.fetchQuery(integratedDiagnosticsQueryOptions);
  } catch {
    return readCachedIntegratedDiagnostics(queryClient);
  }
}
