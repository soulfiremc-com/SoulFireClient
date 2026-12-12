import {
  ActivityIcon,
  UsersIcon,
  ArrowLeftRightIcon,
  NetworkIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  StatTile,
  StatTileGrid,
  StatTileSkeleton,
} from "@/components/stat-tile.tsx";
import type { MetricsSnapshot } from "@/generated/soulfire/metrics_pb";
import {
  formatBytesPerSecond,
  formatMilliseconds,
  formatNumber,
} from "@/lib/format.ts";

const STAT_IDS = ["connected", "traffic", "tick", "packets"] as const;
type StatId = (typeof STAT_IDS)[number];

function trafficOf(snapshot: MetricsSnapshot) {
  return snapshot.bytesSentPerSecond + snapshot.bytesReceivedPerSecond;
}

function packetsOf(snapshot: MetricsSnapshot) {
  return snapshot.packetsSentPerSecond + snapshot.packetsReceivedPerSecond;
}

const tones = {
  connected: "text-chart-2",
  traffic: "text-primary",
  tick: "text-chart-3",
  packets: "text-chart-5",
};
const icons = {
  connected: UsersIcon,
  traffic: ArrowLeftRightIcon,
  tick: ActivityIcon,
  packets: NetworkIcon,
};
const STATS: Record<
  StatId,
  {
    value: (snapshot: MetricsSnapshot) => number;
    format: (value: number) => string;
  }
> = {
  connected: {
    value: (snapshot) => snapshot.botsOnline,
    format: (value) => formatNumber(value),
  },
  traffic: { value: trafficOf, format: formatBytesPerSecond },
  tick: {
    value: (snapshot) => snapshot.avgTickDurationMs,
    format: (value) => formatMilliseconds(value, 1),
  },
  packets: {
    value: packetsOf,
    format: (value) => formatNumber(Math.round(value)),
  },
};

/** Fleet metrics as cards with a value, a sparkline, and the window peak. */
export function FleetStatCards({
  snapshots,
  pending,
}: {
  snapshots: readonly MetricsSnapshot[] | undefined;
  pending: boolean;
}) {
  const { t } = useTranslation("instance");
  const latest = snapshots?.at(-1);

  // Without a snapshot the cards would only show placeholders, so hide them.
  if (!pending && latest === undefined) return null;

  return (
    <StatTileGrid className="grid-cols-2 gap-px bg-border lg:grid-cols-4">
      {STAT_IDS.map((id) => {
        if (latest === undefined) {
          return <StatTileSkeleton key={id} className="h-36" />;
        }
        const Icon = icons[id];
        const stat = STATS[id];
        const values = snapshots?.map((snapshot) => stat.value(snapshot)) ?? [];
        return (
          <StatTile
            key={id}
            tone={tones[id]}
            icon={
              <span className={tones[id]}>
                <Icon className="size-4" aria-hidden="true" />
              </span>
            }
            label={t(`overview.stats.${id}`)}
            value={
              <>
                {stat.format(stat.value(latest))}
                {id === "connected" && (
                  <span className="text-base font-normal text-muted-foreground">
                    {" / "}
                    {formatNumber(latest.botsTotal)}
                  </span>
                )}
              </>
            }
            trend={values}
            footer={t("overview.stats.peak", {
              value: stat.format(Math.max(...values, 0)),
            })}
          />
        );
      })}
    </StatTileGrid>
  );
}
