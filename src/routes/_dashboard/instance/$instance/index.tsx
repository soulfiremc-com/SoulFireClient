import { create } from "@bufbuild/protobuf";
import { useAtomValue } from "@effect/atom-react";
import {
  useIsMutating,
  useQuery,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { SquareTerminalIcon } from "lucide-react";
import { Suspense, use, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ControlsMenu from "@/components/controls-menu.tsx";
import { botStateScope } from "@/lib/operation-scope.ts";
import { ActivityTimeline } from "@/components/instance-overview/activity-timeline.tsx";
import { BotListPreview } from "@/components/instance-overview/bot-list-preview.tsx";
import { DetailedMetrics } from "@/components/instance-overview/detailed-metrics.tsx";
import { FleetStatCards } from "@/components/instance-overview/fleet-stat-cards.tsx";
import { FleetStatus } from "@/components/instance-overview/fleet-status.tsx";
import { FleetTimeline } from "@/components/instance-overview/fleet-timeline.tsx";
import { FirstBotSetup } from "@/components/instance-setup/first-bot-setup.tsx";
import { LiveFeed } from "@/components/instance-overview/live-feed.tsx";
import { PluginStatsPanel } from "@/components/instance-overview/plugin-stats-panel.tsx";
import InstancePageLayout from "@/components/nav/instance/instance-page-layout.tsx";
import { TerminalComponent } from "@/components/terminal.tsx";
import { TransportContext } from "@/components/providers/transport-context";
import { SupportReminder } from "@/components/support-reminder";
import { Button } from "@/components/ui/button.tsx";
import {
  Credenza,
  CredenzaBody,
  CredenzaContent,
  CredenzaDescription,
  CredenzaHeader,
  CredenzaTitle,
} from "@/components/ui/credenza.tsx";
import { Skeleton } from "@/components/ui/skeleton";
import { InstancePermission } from "@/generated/soulfire/common_pb";
import {
  InstanceLogScopeSchema,
  type LogScope,
  LogScopeSchema,
} from "@/generated/soulfire/logs_pb";
import i18n from "@/lib/i18n";
import { staticRouteChrome } from "@/lib/route-title.ts";
import { botStatusQueryOptions } from "@/lib/bot-status-query.ts";
import { getBotDisplayState } from "@/lib/bot-fleet";
import { isImpersonating } from "@/lib/web-rpc";
import {
  isFirstBotSetupDismissed,
  isFirstBotSetupStarted,
  markFirstBotSetupStarted,
  shouldShowFirstBotSetup,
} from "@/lib/first-bot-setup.ts";
import { hasInstancePermission } from "@/lib/utils.tsx";

export const Route = createFileRoute("/_dashboard/instance/$instance/")({
  beforeLoad: () =>
    staticRouteChrome(() => i18n.t("common:pageName.overview"), {
      kind: "dynamic",
      name: "house",
    }),
  component: Overview,
});

function Overview() {
  const { t } = useTranslation("common");

  return (
    <InstancePageLayout
      extraCrumbs={[{ id: "controls", content: t("breadcrumbs.controls") }]}
      pageName={t("pageName.overview")}
      pageActions={<OverviewActions />}
      loadingSkeleton={<OverviewSkeleton />}
    >
      <Content />
    </InstancePageLayout>
  );
}

function Content() {
  const { instance } = Route.useParams();
  return (
    <div className="flex w-full flex-col gap-5">
      <Suspense fallback={<OverviewContentSkeleton />}>
        <OverviewContentSection key={instance} />
      </Suspense>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex w-full flex-col gap-5">
      <OverviewContentSkeleton />
    </div>
  );
}

function OverviewContentSkeleton() {
  const { t } = useTranslation("instance");
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-16 w-full" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(["connected", "traffic", "tick", "packets"] as const).map((id) => (
          <div key={id} className="flex flex-col gap-2 rounded-xl border p-3">
            <span className="font-mono text-xs tracking-wider text-muted-foreground uppercase">
              {t(`overview.stats.${id}`)}
            </span>
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-full" />
          </div>
        ))}
      </div>
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_16rem] xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section className="flex min-w-0 flex-col gap-3">
          <h3 className="text-base font-semibold">
            {t("overview.liveFeed.title")}
          </h3>
          <div className="rounded-lg border bg-card p-4">
            <div className="flex gap-3 text-xs text-muted-foreground">
              <span>{t("overview.liveFeed.columns.bot")}</span>
              <span>{t("overview.liveFeed.columns.message")}</span>
            </div>
            <div className="h-48 pt-4">
              <Skeleton className="h-4 w-1/2" />
            </div>
          </div>
        </section>
        <section className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">
            {t("overview.bots.title")}
          </h3>
          <Skeleton className="h-14 w-full" />
        </section>
      </div>
    </div>
  );
}

/** Fleet controls and the logs dialog, shown next to the page heading. */
function OverviewActions() {
  const { t } = useTranslation("common");
  const { t: tInstance } = useTranslation("instance");
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const [logsOpen, setLogsOpen] = useState(false);
  const logScope = useMemo<LogScope>(
    () =>
      create(LogScopeSchema, {
        scope: {
          case: "instance",
          value: create(InstanceLogScopeSchema, {
            instanceId: instanceInfo.id,
          }),
        },
      }),
    [instanceInfo.id],
  );
  const canViewLogs = hasInstancePermission(
    instanceInfo,
    InstancePermission.INSTANCE_SUBSCRIBE_LOGS,
  );

  return (
    <>
      <Suspense fallback={<Skeleton className="h-8 w-56" />}>
        <ControlsMenu />
      </Suspense>
      {canViewLogs && (
        <>
          {/* Logs only opens a view, so it stays quieter than the fleet controls. */}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLogsOpen(true);
            }}
          >
            <SquareTerminalIcon data-icon="inline-start" />
            {t("pageName.logs")}
          </Button>
          <Credenza open={logsOpen} onOpenChange={setLogsOpen}>
            <CredenzaContent className="overflow-hidden sm:max-w-5xl">
              <CredenzaHeader>
                <CredenzaTitle>{t("pageName.logs")}</CredenzaTitle>
                <CredenzaDescription>
                  {tInstance("overview.logsDescription")}
                </CredenzaDescription>
              </CredenzaHeader>
              <CredenzaBody className="pb-4 md:px-0 md:pb-0">
                {logsOpen && (
                  <TerminalComponent
                    scope={logScope}
                    className="h-[min(36rem,60dvh)]"
                  />
                )}
              </CredenzaBody>
            </CredenzaContent>
          </Credenza>
        </>
      )}
    </>
  );
}

function OverviewContentSection() {
  const transport = use(TransportContext);
  const { instanceInfoQueryOptions, metricsQueryOptions } =
    Route.useRouteContext();
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const mutating = useIsMutating() > 0;
  // Bot state changes run on the Effect Atom runtime, not as mutations.
  const botStatePending = useAtomValue(botStateScope.pending(instanceInfo.id));
  const mutationsPending = mutating || botStatePending;
  const canReadBots = hasInstancePermission(
    instanceInfo,
    InstancePermission.READ_BOT_INFO,
  );
  const canViewAuditLog = hasInstancePermission(
    instanceInfo,
    InstancePermission.READ_INSTANCE_AUDIT_LOGS,
  );
  const {
    data: metricsData,
    isPending,
    isError: metricsError,
  } = useQuery({
    ...metricsQueryOptions,
    enabled: canReadBots,
  });
  const {
    data: botStatus,
    isPending: botStatusPending,
    isError: botStatusError,
  } = useQuery({
    ...botStatusQueryOptions(instanceInfo.id),
    enabled: canReadBots,
  });
  const [setupDismissed, setSetupDismissed] = useState(() =>
    isFirstBotSetupDismissed(instanceInfo.id),
  );
  const shouldOfferSetup =
    !botStatusPending &&
    shouldShowFirstBotSetup({
      accountCount: instanceInfo.profile.accounts.length,
      desiredCount: instanceInfo.botSummary?.desiredBots ?? 0,
      onlineCount: botStatus?.bots.filter((bot) => bot.isOnline).length ?? 0,
      dismissed: setupDismissed,
      started: isFirstBotSetupStarted(instanceInfo.id),
    });
  // Keep the guide mounted after Start so it can report the connection result.
  const [setupActive, setSetupActive] = useState(false);
  if (shouldOfferSetup && !setupActive) {
    markFirstBotSetupStarted(instanceInfo.id);
    setSetupActive(true);
  }
  const showSetup = setupActive && !setupDismissed;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {canReadBots && !showSetup && (
        <div className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
          <FleetStatus instanceInfo={instanceInfo} />
          <FleetStatCards
            snapshots={metricsData?.snapshots}
            pending={isPending}
          />
        </div>
      )}
      {transport && !isImpersonating() && (
        <SupportReminder
          ready={
            canReadBots &&
            !showSetup &&
            !isPending &&
            !botStatusPending &&
            !metricsError &&
            !botStatusError &&
            !mutationsPending &&
            !botStatus.bots.some((bot) =>
              ["starting", "stopping", "failed", "retrying"].includes(
                getBotDisplayState(bot),
              ),
            )
          }
        />
      )}
      <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,31%)]">
        {showSetup ? (
          <FirstBotSetup
            instanceInfo={instanceInfo}
            onDismiss={() => {
              setSetupDismissed(true);
            }}
          />
        ) : (
          <div className="flex min-w-0 flex-col gap-6">
            <LiveFeed
              key={instanceInfo.id}
              instanceId={instanceInfo.id}
              canWatch={canReadBots}
            />
            {canReadBots && (
              <FleetTimeline
                instanceInfo={instanceInfo}
                snapshots={metricsData?.snapshots}
              />
            )}
          </div>
        )}
        {(canReadBots || canViewAuditLog) && (
          <div className="flex min-w-0 flex-col gap-6">
            {canReadBots && <BotListPreview instanceInfo={instanceInfo} />}
            <ActivityTimeline
              instanceId={instanceInfo.id}
              canView={canViewAuditLog}
            />
            <PluginStatsPanel
              instanceId={instanceInfo.id}
              canView={canReadBots}
            />
          </div>
        )}
      </div>
      {canReadBots && metricsData && metricsData.snapshots.length >= 2 && (
        <DetailedMetrics metricsData={metricsData} />
      )}
    </div>
  );
}
