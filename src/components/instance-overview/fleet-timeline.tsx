import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLinkIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import type { MetricsSnapshot } from "@/generated/soulfire/metrics_pb";
import { useBotStateHistory } from "@/hooks/use-bot-state-history.ts";
import type { BotDisplayState } from "@/lib/bot-fleet.ts";
import {
  BOT_HISTORY_WINDOW_MS,
  type BotStateSegment,
} from "@/lib/bot-state-history.ts";
import { botStatusQueryOptions } from "@/lib/bot-status-query.ts";
import { botDisplayName } from "@/lib/bot-with-status.ts";
import { formatShortTime } from "@/lib/format.ts";
import type { InstanceInfoQueryData } from "@/lib/types.ts";
import { cn, timestampToDate } from "@/lib/utils.tsx";
import { BOT_STATE_META } from "./fleet-status-meta.ts";

import { Number as Num, Option } from "effect";
import { millisToIso } from "@/lib/clock.ts";

const MAX_ROWS = 8;
/** Columns of the connected bots chart, 30 seconds each. */
const CONNECTED_SLOTS = 60;
const MINUTE_MS = 60_000;

/** Bots that need attention come first, then bots that changed recently. */
const ROW_ORDER: readonly BotDisplayState[] = [
  "failed",
  "retrying",
  "starting",
  "stopping",
  "connected",
  "stopped",
];

/**
 * Filled blocks are healthy or settling. Dashed outlines mark states that
 * need attention, so they stand out without more color.
 */
const SEGMENT_CLASS: Record<BotDisplayState, string> = {
  connected: "bg-success/70 hover:bg-success",
  starting: "bg-warning-muted/60 hover:bg-warning-muted",
  retrying:
    "border border-dashed border-warning-strong bg-warning-strong/15 hover:bg-warning-strong/30",
  failed:
    "border border-dashed border-destructive bg-destructive/15 hover:bg-destructive/30",
  stopping: "bg-muted-foreground/40 hover:bg-muted-foreground/60",
  stopped: "",
};

const LEGEND_STATES: readonly BotDisplayState[] = [
  "connected",
  "starting",
  "retrying",
  "failed",
];

function percentOf(time: number, start: number): number {
  return Num.clamp(((time - start) / BOT_HISTORY_WINDOW_MS) * 100, {
    minimum: 0,
    maximum: 100,
  });
}

/**
 * Share of bots online per 30 second slot, from the server's metrics. The
 * latest snapshot in a slot wins. Slots without data are left out.
 */
function connectedSlots(
  snapshots: readonly MetricsSnapshot[],
  start: number,
): { slot: number; share: number }[] {
  const shares = new Map<number, number>();
  const slotMs = BOT_HISTORY_WINDOW_MS / CONNECTED_SLOTS;
  for (const snapshot of snapshots) {
    if (!snapshot.timestamp) continue;
    const slot = Math.floor(
      (timestampToDate(snapshot.timestamp).getTime() - start) / slotMs,
    );
    if (slot < 0 || slot >= CONNECTED_SLOTS) continue;
    shares.set(
      slot,
      Option.getOrElse(
        Num.divide(snapshot.botsOnline, snapshot.botsTotal),
        () => 0,
      ),
    );
  }
  return [...shares].map(([slot, share]) => ({ slot, share }));
}

function SegmentBlock({
  segment,
  windowStart,
  now,
  botName,
  botId,
  instanceId,
}: {
  segment: BotStateSegment;
  windowStart: number;
  now: number;
  botName: string;
  botId: string;
  instanceId: string;
}) {
  const { t } = useTranslation("instance");
  const end = segment.end ?? now;
  const left = percentOf(segment.start, windowStart);
  const width = percentOf(end, windowStart) - left;
  const meta = BOT_STATE_META[segment.state];
  const minutes = Math.round(
    (end - Math.max(segment.start, windowStart)) / MINUTE_MS,
  );
  const range = t("overview.fleetTimeline.range", {
    from: formatShortTime(segment.start),
    to:
      segment.end === null
        ? t("overview.fleetTimeline.now")
        : formatShortTime(segment.end),
  });
  const duration =
    minutes < 1
      ? t("overview.fleetTimeline.underMinute")
      : t("overview.fleetTimeline.minutes", { count: minutes });
  const stateLabel = t(`bots.displayState.${segment.state}`);

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={t("overview.fleetTimeline.segmentLabel", {
              name: botName,
              state: stateLabel,
              range,
            })}
            className={cn(
              "absolute inset-y-1 left-(--segment-left) w-(--segment-width) min-w-1 rounded-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              SEGMENT_CLASS[segment.state],
            )}
            // The block's place comes from live timing data, not a class.
            style={{
              "--segment-left": `${left}%`,
              "--segment-width": `${width}%`,
            }}
          />
        }
      />
      <PopoverContent align="start" className="w-72">
        <PopoverHeader>
          <PopoverTitle>{botName}</PopoverTitle>
          <PopoverDescription>
            <span className="inline-flex items-center gap-1.5">
              <meta.icon
                aria-hidden="true"
                className={cn(
                  "size-3.5",
                  meta.text,
                  meta.spin && "motion-safe:animate-spin",
                )}
              />
              {stateLabel}
            </span>
          </PopoverDescription>
        </PopoverHeader>
        <p className="font-mono text-xs text-muted-foreground tabular-nums">
          {range} · {duration}
        </p>
        {segment.error && (
          <p className="font-mono text-xs wrap-break-word text-muted-foreground select-text">
            {segment.error}
          </p>
        )}
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          nativeButton={false}
          render={
            <Link
              to="/instance/$instance/bot/$botId"
              params={{ instance: instanceId, botId }}
            />
          }
        >
          <ExternalLinkIcon data-icon="inline-start" />
          {t("overview.fleetTimeline.openBot")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/**
 * One row per bot showing its states over the last 30 minutes, under a
 * chart of how much of the fleet was online. The server keeps only the
 * current bot state, so the rows fill in while the app stays open.
 */
export function FleetTimeline({
  instanceInfo,
  snapshots,
}: {
  instanceInfo: InstanceInfoQueryData;
  snapshots: readonly MetricsSnapshot[] | undefined;
}) {
  const { t } = useTranslation("instance");
  const { data } = useQuery(botStatusQueryOptions(instanceInfo.id));
  const history = useBotStateHistory(instanceInfo.id, data?.bots);
  const accountsById = new Map(
    instanceInfo.profile.accounts.map((account) => [
      account.profileId,
      account,
    ]),
  );
  const entriesById = new Map(data?.bots.map((bot) => [bot.profileId, bot]));
  const now = history.now;
  const windowStart = now - BOT_HISTORY_WINDOW_MS;

  const rows = [...history.bots]
    .filter(
      ([id, segments]) =>
        accountsById.has(id) &&
        segments.some((segment) => segment.state !== "stopped"),
    )
    .map(([id, segments]) => ({
      id,
      segments,
      state: segments.at(-1)?.state ?? "stopped",
      changedAt: segments.at(-1)?.start ?? 0,
      name: botDisplayName(accountsById.get(id), entriesById.get(id)),
    }))
    .toSorted(
      (a, b) =>
        ROW_ORDER.indexOf(a.state) - ROW_ORDER.indexOf(b.state) ||
        b.changedAt - a.changedAt ||
        a.name.localeCompare(b.name),
    );
  const shownRows = rows.slice(0, MAX_ROWS);
  const hiddenCount = rows.length - shownRows.length;
  const slots = connectedSlots(snapshots ?? [], windowStart);
  const hasConnectedData = slots.length > 0;
  const ticks = [30, 20, 10].map((minutesAgo) => ({
    minutesAgo,
    time: now - minutesAgo * MINUTE_MS,
  }));

  return (
    <section
      aria-labelledby="fleet-timeline-title"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 id="fleet-timeline-title" className="text-base font-semibold">
          {t("overview.fleetTimeline.title")}
        </h3>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
          {LEGEND_STATES.map((state) => (
            <li key={state} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn("h-2.5 w-4 rounded-xs", SEGMENT_CLASS[state])}
              />
              {t(`bots.displayState.${state}`)}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2 rounded-lg border bg-card p-4">
        {now === 0 ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            <div className="flex gap-3">
              <ul className="flex w-24 shrink-0 flex-col gap-2 sm:w-36">
                {hasConnectedData && (
                  <li className="flex h-8 items-center font-mono text-xs tracking-wider text-muted-foreground uppercase">
                    {t("overview.fleetTimeline.connected")}
                  </li>
                )}
                {shownRows.map((row) => (
                  <li key={row.id} className="flex h-6 min-w-0 items-center">
                    <Link
                      to="/instance/$instance/bot/$botId"
                      params={{ instance: instanceInfo.id, botId: row.id }}
                      className="truncate text-sm hover:underline"
                      title={row.name}
                    >
                      {row.name}
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="relative flex min-w-0 flex-1 flex-col gap-2">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/3 border-l border-dashed"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-2/3 border-l border-dashed"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-px bg-foreground"
                />
                {hasConnectedData && (
                  <svg
                    aria-hidden="true"
                    className="h-8 w-full"
                    viewBox={`0 0 ${CONNECTED_SLOTS * 3} 32`}
                    preserveAspectRatio="none"
                  >
                    {slots.map(({ slot, share }) => (
                      <rect
                        key={slot}
                        x={slot * 3}
                        y={32 - Math.max(1, share * 32)}
                        width={2}
                        height={Math.max(1, share * 32)}
                        className="fill-muted-foreground/50"
                      />
                    ))}
                  </svg>
                )}
                {shownRows.map((row) => (
                  <div
                    key={row.id}
                    className="relative h-6 rounded-sm bg-muted/40"
                  >
                    {row.segments
                      .filter((segment) => segment.state !== "stopped")
                      .map((segment) => (
                        <SegmentBlock
                          key={segment.start}
                          segment={segment}
                          windowStart={windowStart}
                          now={now}
                          botName={row.name}
                          botId={row.id}
                          instanceId={instanceInfo.id}
                        />
                      ))}
                  </div>
                ))}
              </div>
            </div>
            {shownRows.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t("overview.fleetTimeline.empty")}
              </p>
            )}
            <div className="flex gap-3">
              <span className="w-24 shrink-0 sm:w-36" />
              <div className="relative h-5 min-w-0 flex-1 font-mono text-xs text-muted-foreground tabular-nums">
                {ticks.map(({ minutesAgo, time }) => (
                  <time
                    key={minutesAgo}
                    dateTime={millisToIso(time)}
                    className={cn(
                      "absolute top-0",
                      minutesAgo === 30 && "left-0",
                      minutesAgo === 20 && "left-1/3 -translate-x-1/2",
                      minutesAgo === 10 && "left-2/3 -translate-x-1/2",
                    )}
                  >
                    {formatShortTime(time)}
                  </time>
                ))}
                <span className="absolute top-0 right-0 rounded-sm bg-foreground px-1.5 text-background">
                  {t("overview.fleetTimeline.now")}
                </span>
              </div>
            </div>
            {hiddenCount > 0 && (
              <Link
                to="/instance/$instance/bots"
                params={{ instance: instanceInfo.id }}
                className="self-start text-sm text-muted-foreground hover:underline"
              >
                {t("overview.fleetTimeline.more", { count: hiddenCount })}
              </Link>
            )}
          </>
        )}
      </div>
    </section>
  );
}
