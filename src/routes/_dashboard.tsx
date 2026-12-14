import { createRpcClient } from "@/lib/rpc";
import { appManagedRuntime } from "@/lib/runtime.ts";
import { pollingInterval } from "@/lib/polling-interval";
import { Effect } from "effect";
import { create } from "@bufbuild/protobuf";
import type { Transport } from "@connectrpc/connect";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  Outlet,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { usePostHog } from "posthog-js/react";
import { Suspense, use, useEffect, useSyncExternalStore } from "react";
import { CommandPaletteProvider } from "@/components/command-palette";
import { CreateInstanceProvider } from "@/components/dialog/create-instance-dialog.tsx";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { demoClientData, demoInstancePermissions } from "@/demo-data.ts";
import { BotFleetSummarySchema } from "@/generated/soulfire/bot_pb";
import { ClientService } from "@/generated/soulfire/client_pb";
import { useProductActivation } from "@/hooks/use-product-activation";
import {
  InstanceListResponseSchema,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import { hasOpenDialog, projectShortcutIndex } from "@/lib/keyboard-shortcuts";
import { isDesktopApp, isMac } from "@/lib/desktop.ts";
import {
  getAnalyticsIdentity,
  syncAnalyticsIdentity,
} from "@/lib/analytics-identity";
import { analyticsConsent, isPostHogConfigured } from "@/lib/posthog.ts";
import { useAnalyticsConsent } from "@/hooks/use-analytics-consent";
import { useSupportReminderUsage } from "@/hooks/use-support-reminder-usage";
import { subscribeToQuerySession } from "@/lib/query-session.ts";
import {
  createTransport,
  isAuthenticated,
  disconnectSession,
  isImpersonating,
} from "@/lib/web-rpc.ts";

/**
 * Runs a dashboard query against the signed-in server. Demo mode has no
 * server, so it returns the demo data instead.
 */
function fetchFromServer<A, E>(
  request: (transport: Transport) => Effect.Effect<A, E>,
  demo: () => A,
  signal: AbortSignal,
): Promise<A> {
  const transport = createTransport();
  // oxlint-disable-next-line eslint/no-restricted-properties -- fetchFromServer is the queryFn of the dashboard queries, and TanStack Query needs its Promise.
  return appManagedRuntime.runPromise(
    transport === null ? Effect.sync(demo) : request(transport),
    { signal },
  );
}

export const Route = createFileRoute("/_dashboard")({
  beforeLoad: (props) => {
    if (isAuthenticated()) {
      const instanceListQueryOptions = queryOptions({
        queryKey: ["instance-list"],
        queryFn: ({ signal }) =>
          fetchFromServer(
            (transport) =>
              createRpcClient(InstanceService, transport).listInstances({}),
            () =>
              create(InstanceListResponseSchema, {
                instances: [
                  {
                    id: "demo",
                    friendlyName: "Demo",
                    icon: "pickaxe",
                    botSummary: create(BotFleetSummarySchema, {
                      totalBots: 1,
                      desiredBots: 1,
                      onlineBots: 1,
                    }),
                    instancePermissions: demoInstancePermissions,
                  },
                ],
              }),
            signal,
          ),
        refetchInterval: pollingInterval(3000),
      });
      const clientDataQueryOptions = queryOptions({
        queryKey: ["client-data"],
        queryFn: ({ signal }) =>
          fetchFromServer(
            (transport) =>
              createRpcClient(ClientService, transport).getClientData({}),
            () => demoClientData,
            signal,
          ),
      });
      return {
        instanceListQueryOptions,
        clientDataQueryOptions,
      };
    }
    // A failed server stop is logged; the start page still opens.
    // oxlint-disable-next-line eslint/no-restricted-properties -- TanStack Router's beforeLoad awaits this Promise before it follows the redirect.
    return appManagedRuntime.runPromise(disconnectSession()).then(() => {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router handles a thrown redirect
      throw redirect({
        to: "/",
        search: {
          redirect: props.location.href,
        },
      });
    });
  },
  loader: (props) => {
    // Demo mode has no server to read from.
    const transport = createTransport();
    if (transport !== null) {
      void props.context.queryClient.prefetchQuery(
        props.context.instanceListQueryOptions,
      );
      void props.context.queryClient.prefetchQuery(
        props.context.clientDataQueryOptions,
      );
    }
    return { transport };
  },
  component: DashboardLayout,
  // Ensure we show the pending component when needed
  wrapInSuspense: true,
});

function InstanceSwitchKeybinds() {
  const navigate = useNavigate();
  const { instanceListQueryOptions } = Route.useRouteContext();
  const { data: instanceList } = useSuspenseQuery(instanceListQueryOptions);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      // Keep keys inside open dialogs and the bot view's captured input.
      if (
        event.defaultPrevented ||
        document.pointerLockElement ||
        hasOpenDialog(document)
      )
        return;
      const index = projectShortcutIndex(event, isMac);
      const instance =
        index === null ? undefined : instanceList.instances[index];
      if (!instance) return;
      event.preventDefault();
      void navigate({
        to: "/instance/$instance",
        params: { instance: instance.id },
      });
    };
    document.addEventListener("keydown", down);
    return () => {
      document.removeEventListener("keydown", down);
    };
  }, [instanceList.instances, navigate]);

  return null;
}

function ClientSession() {
  const posthog = usePostHog();
  const consent = useAnalyticsConsent();
  const transport = use(TransportContext);
  const { clientDataQueryOptions } = Route.useRouteContext();
  const { data: clientInfo } = useSuspenseQuery(clientDataQueryOptions);
  const installationId = clientInfo.serverInfo?.installationId;
  const identity =
    transport && !isImpersonating()
      ? getAnalyticsIdentity(installationId, clientInfo.id)
      : null;

  useEffect(() => {
    if (!isPostHogConfigured || consent !== "granted") return;

    syncAnalyticsIdentity(
      posthog,
      identity,
      {
        role: clientInfo.role,
        installation_id: installationId ?? "",
        analytics_identity_version: 2,
      },
      () => {
        analyticsConsent.resetIdentity(true);
      },
    );
  }, [clientInfo.role, identity, installationId, posthog, consent]);

  useProductActivation(identity ?? "", identity !== null);
  useSupportReminderUsage(clientInfo.id, !isImpersonating());

  return null;
}

function DashboardLayout() {
  const loaderData = Route.useLoaderData();
  const signedIn = useSyncExternalStore(
    subscribeToQuerySession,
    isAuthenticated,
  );

  // Sign-out removes the credentials before the start page opens. Unmount the
  // dashboard at once, so its polling queries stop instead of running without
  // a server address or token.
  if (!signedIn) return null;

  return (
    <TransportContext value={loaderData.transport}>
      <Suspense>
        <ClientSession />
        {/* Browsers use Ctrl+1 to 9 to switch tabs, so only the desktop app takes them. */}
        {isDesktopApp() && <InstanceSwitchKeybinds />}
      </Suspense>
      {isImpersonating() && (
        <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden border-4 border-sidebar-primary" />
      )}
      <CreateInstanceProvider>
        <CommandPaletteProvider>
          <Outlet />
        </CommandPaletteProvider>
      </CreateInstanceProvider>
    </TransportContext>
  );
}
