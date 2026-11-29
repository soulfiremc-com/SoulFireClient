import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import type { MetricsSnapshot } from "@/generated/soulfire/metrics_pb";
import {
  formatBytesPerSecond,
  formatMilliseconds,
  formatNumber,
} from "@/lib/format.ts";
import { cn } from "@/lib/utils.tsx";

const SPARK_BARS = 40;

const STAT_IDS = ["connected", "traffic", "tick", "packets"] as const;
type StatId = (typeof STAT_IDS)[number];

function trafficOf(snapshot: MetricsSnapshot) {
  return snapshot.bytesSentPerSecond + snapshot.bytesReceivedPerSecond;
}

function packetsOf(snapshot: MetricsSnapshot) {
  return snapshot.packetsSentPerSecond + snapshot.packetsReceivedPerSecond;
}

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

/**
 * Averages the values into at most `count` bars, so a long history and a
 * short one both fill the same width.
 */
function bucket(values: readonly number[], count: number): number[] {
  if (values.length <= count) return [...values];
  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor((index * values.length) / count);
    const to = Math.floor(((index + 1) * values.length) / count);
    const slice = values.slice(from, to);
    return slice.reduce((sum, value) => sum + value, 0) / slice.length;
  });
}

/** Small bar chart of recent values. The newest bar is drawn stronger. */
function Sparkline({ values }: { values: readonly number[] }) {
  const bars = bucket(values, SPARK_BARS);
  const max = Math.max(...bars, 0);
  return (
    <svg
      aria-hidden="true"
      className="h-8 w-full"
      viewBox={`0 0 ${SPARK_BARS * 3} 32`}
      preserveAspectRatio="none"
    >
      {bars.map((value, index) => {
        const height = max === 0 ? 1 : Math.max(1, (value / max) * 32);
        const x = (SPARK_BARS - bars.length + index) * 3;
        return (
          <rect
            // Each bar is a fixed slot on the x axis, so its position is its identity.
            key={x}
            x={x}
            y={32 - height}
            width={2}
            height={height}
            className={
              index === bars.length - 1
                ? "fill-foreground"
                : "fill-muted-foreground/40"
            }
          />
        );
      })}
    </svg>
  );
}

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
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {STAT_IDS.map((id) => {
        const stat = STATS[id];
        const values = snapshots?.map((snapshot) => stat.value(snapshot)) ?? [];
        const peak = Math.max(...values, 0);
        return (
          <div key={id} className="flex flex-col rounded-xl border bg-muted/40">
            <div className="flex flex-col gap-2 rounded-lg border-b bg-card p-3">
              <dt className="font-mono text-xs tracking-wider text-muted-foreground uppercase">
                {t(`overview.stats.${id}`)}
              </dt>
              <dd className="flex flex-col gap-2">
                {latest === undefined ? (
                  <>
                    <Skeleton className="h-8 w-20" />
                    <Skeleton className="h-8 w-full" />
                  </>
                ) : (
                  <>
                    <span className="font-mono text-2xl font-semibold tabular-nums">
                      {stat.format(stat.value(latest))}
                      {id === "connected" && (
                        <span className="text-base font-normal text-muted-foreground">
                          {" / "}
                          {formatNumber(latest.botsTotal)}
                        </span>
                      )}
                    </span>
                    <Sparkline values={values} />
                  </>
                )}
              </dd>
            </div>
            <p
              className={cn(
                "px-3 py-1.5 font-mono text-xs text-muted-foreground tabular-nums",
                latest === undefined && "invisible",
              )}
            >
              {t("overview.stats.peak", { value: stat.format(peak) })}
            </p>
          </div>
        );
      })}
    </dl>
  );
}
