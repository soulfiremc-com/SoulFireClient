import { useQuery } from "@tanstack/react-query";
import { useBotStateHistory } from "@/hooks/use-bot-state-history";
import { botStatusQueryOptions } from "@/lib/bot-status-query";
import { FleetStatCards } from "./fleet-stat-cards";
import { FleetTimeline } from "./fleet-timeline";
import { PluginStatsPanel } from "./plugin-stats-panel";
import type { InstanceInfoQueryData } from "@/lib/types";
import { ChevronDownIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import type { GetInstanceMetricsResponse } from "@/generated/soulfire/metrics_pb";
import { cn } from "@/lib/utils.tsx";

// The charts pull in Recharts, so load them when the section opens.
const loadDetailedMetricsCharts = () =>
  import("@/components/instance-overview/detailed-metrics-charts.tsx");
const DetailedMetricsCharts = lazy(loadDetailedMetricsCharts);

function DetailedMetricsSkeleton() {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-4">
      <Skeleton className="h-72" />
      <Skeleton className="h-72" />
      <Skeleton className="h-72" />
      <Skeleton className="h-72" />
    </div>
  );
}

/// Collapsed-by-default section holding the trimmed set of detailed charts.
export function DetailedMetrics({
  metricsData,
  instanceInfo,
  pending,
}: {
  instanceInfo: InstanceInfoQueryData;
  pending: boolean;
  metricsData: GetInstanceMetricsResponse | undefined;
}) {
  const { t } = useTranslation("instance");
  const [open, setOpen] = useState(false);
  // Keep recording while the charts are closed, using the existing overview poll.
  const { data } = useQuery({
    ...botStatusQueryOptions(instanceInfo.id),
    refetchInterval: false,
  });
  const history = useBotStateHistory(instanceInfo.id, data?.bots);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        render={<Button variant="ghost" size="sm" />}
        onPointerEnter={() => void loadDetailedMetricsCharts()}
        onFocus={() => void loadDetailedMetricsCharts()}
      >
        <ChevronDownIcon
          data-icon="inline-start"
          className={cn("transition-transform", open && "rotate-180")}
        />
        {t("overview.detailed.title")}
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-3">
        <div className="flex min-w-0 flex-col gap-6">
          {pending || metricsData?.snapshots.length ? (
            <div className="overflow-hidden rounded-xl border bg-card">
              <FleetStatCards
                snapshots={metricsData?.snapshots}
                pending={pending}
              />
            </div>
          ) : null}
          <FleetTimeline
            history={history}
            bots={data?.bots}
            instanceInfo={instanceInfo}
            snapshots={metricsData?.snapshots}
          />
          <PluginStatsPanel instanceId={instanceInfo.id} canView />
          {metricsData && metricsData.snapshots.length >= 2 && (
            <Suspense fallback={<DetailedMetricsSkeleton />}>
              <DetailedMetricsCharts metricsData={metricsData} />
            </Suspense>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
