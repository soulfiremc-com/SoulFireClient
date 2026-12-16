import { forkApp } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { Effect } from "effect";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { ServerIcon } from "lucide-react";
import {
  AggregateBotsChart,
  CpuUsageChart,
  MemoryUsageChart,
  ServerMetricsTiles,
  ThreadCountChart,
} from "@/components/admin-metrics/server-metrics-charts.tsx";
import { LivePill } from "@/components/live-pill.tsx";
import {
  StatTile,
  StatTileGrid,
  StatTileSkeleton,
} from "@/components/stat-tile.tsx";
import UserPageLayout from "@/components/nav/user/user-page-layout.tsx";
import { Skeleton } from "@/components/ui/skeleton";
import { GlobalPermission, UserRole } from "@/generated/soulfire/common_pb";
import { formatNumber, formatUptime } from "@/lib/format.ts";
import { generateN } from "@/lib/generate-n.ts";
import i18n from "@/lib/i18n";
import { staticRouteChrome } from "@/lib/route-title.ts";
import { hasGlobalPermission } from "@/lib/utils.tsx";

export const Route = createFileRoute("/_dashboard/user/admin/")({
  beforeLoad: () =>
    staticRouteChrome(() => i18n.t("common:pageName.overview"), {
      kind: "dynamic",
      name: "chart-area",
    }),
  loader: (props) => {
    const {
      queryClient,
      clientDataQueryOptions,
      usersQueryOptions,
      serverMetricsOptions,
    } = props.context;
    // Users need READ_USER and server metrics need READ_SERVER_CONFIG.
    // Without them the requests always fail.
    forkApp(
      externalCall(() =>
        queryClient.ensureQueryData(clientDataQueryOptions),
      ).pipe(
        Effect.flatMap((clientInfo) =>
          Effect.all(
            [
              hasGlobalPermission(clientInfo, GlobalPermission.READ_USER)
                ? externalCall(() =>
                    queryClient.prefetchQuery(usersQueryOptions),
                  )
                : Effect.void,
              hasGlobalPermission(
                clientInfo,
                GlobalPermission.READ_SERVER_CONFIG,
              )
                ? externalCall(() =>
                    queryClient.prefetchQuery(serverMetricsOptions),
                  )
                : Effect.void,
            ],
            { concurrency: 2, discard: true },
          ),
        ),
        Effect.catch(() =>
          Effect.logDebug("Could not prefetch the administration page"),
        ),
      ),
    );
  },
  component: OverviewPage,
});

// Matches the number of tiles a full server metrics snapshot shows.
const METRIC_TILE_COUNT = 4;

const TILE_GRID_CLASS = "grid-cols-2 lg:grid-cols-4";

function AdminOverviewSkeleton() {
  return (
    <div className="flex size-full grow flex-col gap-6">
      <Skeleton className="h-16 w-full" />
      <StatTileGrid className="grid-cols-2">
        <StatTileSkeleton />
        <StatTileSkeleton />
      </StatTileGrid>
      <StatTileGrid className={TILE_GRID_CLASS}>
        {generateN(METRIC_TILE_COUNT).map((slot) => (
          <StatTileSkeleton key={slot} className="h-36" />
        ))}
      </StatTileGrid>
    </div>
  );
}

function OverviewPage() {
  const { t } = useTranslation("common");

  return (
    <UserPageLayout
      showUserCrumb={false}
      extraCrumbs={[
        {
          id: "admin",
          content: t("breadcrumbs.admin"),
        },
      ]}
      pageName={t("pageName.overview")}
      loadingSkeleton={<AdminOverviewSkeleton />}
    >
      <Content />
    </UserPageLayout>
  );
}

function Content() {
  const { t } = useTranslation("admin");
  const { clientDataQueryOptions } = Route.useRouteContext();
  const { data: clientInfo } = useSuspenseQuery(clientDataQueryOptions);
  // Each section needs its own permission. Without it the request fails and
  // would take the rest of the overview down with it.
  const canReadUsers = hasGlobalPermission(
    clientInfo,
    GlobalPermission.READ_USER,
  );
  const canReadMetrics = hasGlobalPermission(
    clientInfo,
    GlobalPermission.READ_SERVER_CONFIG,
  );

  return (
    <div className="flex size-full grow flex-col gap-6">
      {canReadMetrics && (
        <Suspense fallback={<Skeleton className="h-16 w-full" />}>
          <ServerBanner />
        </Suspense>
      )}
      <StatTileGrid className="grid-cols-2">
        {canReadUsers && (
          <Suspense fallback={<StatTileSkeleton />}>
            <UsersTile />
          </Suspense>
        )}
        <Suspense fallback={<StatTileSkeleton />}>
          <ProjectsTile />
        </Suspense>
      </StatTileGrid>
      {canReadMetrics && (
        <StatTileGrid className={TILE_GRID_CLASS}>
          <Suspense
            fallback={generateN(METRIC_TILE_COUNT).map((slot) => (
              <StatTileSkeleton key={slot} className="h-36" />
            ))}
          >
            <MetricTiles />
          </Suspense>
        </StatTileGrid>
      )}
      {canReadMetrics && (
        <section className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">
            {t("overview.serverMetrics.sectionTitle")}
          </h3>
          <Suspense fallback={<MetricChartsSkeleton />}>
            <MetricCharts />
          </Suspense>
        </section>
      )}
    </div>
  );
}

function UsersTile() {
  const { t } = useTranslation("admin");
  const { usersQueryOptions } = Route.useRouteContext();
  const { data: userList } = useSuspenseQuery(usersQueryOptions);
  const total = userList.users.length;
  const admins = userList.users.filter(
    (user) => user.role === UserRole.ADMIN,
  ).length;

  return (
    <StatTile
      label={t("overview.stats.users")}
      value={formatNumber(total)}
      footer={t("overview.stats.admins", { count: admins })}
    />
  );
}

function ProjectsTile() {
  const { t } = useTranslation("admin");
  const { instanceListQueryOptions } = Route.useRouteContext();
  const { data: instanceList } = useSuspenseQuery(instanceListQueryOptions);
  const total = instanceList.instances.length;
  const active = instanceList.instances.filter(
    (instance) => (instance.botSummary?.desiredBots ?? 0) > 0,
  ).length;

  return (
    <StatTile
      label={t("overview.stats.projects")}
      value={formatNumber(total)}
      footer={t("overview.stats.active", { count: active })}
    />
  );
}

function MetricTiles() {
  const { serverMetricsOptions } = Route.useRouteContext();
  const { data: serverMetrics } = useSuspenseQuery(serverMetricsOptions);
  return <ServerMetricsTiles snapshots={serverMetrics.snapshots} />;
}

/** Says that the server runs, for how long, and when the data last updated. */
function ServerBanner() {
  const { t } = useTranslation("admin");
  const { serverMetricsOptions } = Route.useRouteContext();
  const {
    data: serverMetrics,
    dataUpdatedAt,
    isError,
  } = useSuspenseQuery(serverMetricsOptions);
  const latest = serverMetrics.snapshots.at(-1);

  return (
    <section
      aria-labelledby="server-banner-title"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border bg-card p-4"
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-full border bg-muted/40"
      >
        <ServerIcon className="size-4.5 text-success-emphasis" />
      </span>
      <div className="flex min-w-56 flex-1 flex-col gap-0.5">
        <h2 id="server-banner-title" className="text-base font-semibold">
          {t("overview.server.running")}
        </h2>
        <p className="font-mono text-xs text-muted-foreground tabular-nums">
          {latest
            ? [
                t("overview.server.uptime", {
                  uptime: formatUptime(Number(latest.uptimeMs)),
                }),
                t("overview.server.cores", {
                  count: latest.availableProcessors,
                }),
              ].join(" · ")
            : t("overview.serverMetrics.collecting")}
        </p>
      </div>
      <LivePill updatedAt={dataUpdatedAt} stale={isError} />
    </section>
  );
}

function MetricChartsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {generateN(4).map((slot) => (
        <Skeleton key={slot} className="h-64 w-full" />
      ))}
    </div>
  );
}

function MetricCharts() {
  const { t } = useTranslation("admin");
  const { serverMetricsOptions } = Route.useRouteContext();
  const { data: serverMetrics } = useSuspenseQuery(serverMetricsOptions);

  // A line needs two samples. The server records one every three seconds.
  if (serverMetrics.snapshots.length < 2) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("overview.serverMetrics.collecting")}
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <CpuUsageChart snapshots={serverMetrics.snapshots} />
      <MemoryUsageChart snapshots={serverMetrics.snapshots} />
      <ThreadCountChart snapshots={serverMetrics.snapshots} />
      <AggregateBotsChart snapshots={serverMetrics.snapshots} />
    </div>
  );
}
