import { CircleAlertIcon, LoaderCircleIcon, RadioIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge.tsx";
import { BOT_STATE_META } from "@/components/instance-overview/fleet-status-meta.ts";
import type { BotFleetSummary } from "@/generated/soulfire/bot_pb";
import type { BotDisplayState } from "@/lib/bot-fleet.ts";
import { cn } from "@/lib/utils.tsx";
import { formatBotFleetSummary } from "./format-bot-fleet-summary.ts";

export function BotFleetSummaryBadge({
  summary,
  className,
}: {
  summary?: BotFleetSummary | undefined;
  className?: string;
}) {
  const { t } = useTranslation("common");
  const desired = summary?.desiredBots ?? 0;
  const pending = (summary?.startingBots ?? 0) + (summary?.retryingBots ?? 0);
  const failed = summary?.failedBots ?? 0;

  return (
    <Badge
      variant={
        failed > 0
          ? "outline-destructive"
          : desired > 0
            ? "outline-success"
            : "outline"
      }
      className={cn(
        "gap-1.5 font-normal",
        failed === 0 && desired === 0 && "text-muted-foreground",
        className,
      )}
    >
      {failed > 0 ? (
        <CircleAlertIcon className="size-3" />
      ) : pending > 0 ? (
        <LoaderCircleIcon className="size-3 animate-spin" />
      ) : (
        <RadioIcon className="size-3" />
      )}
      <span>{formatBotFleetSummary(t, summary)}</span>
    </Badge>
  );
}

/**
 * A thin bar with one segment per bot state, so a project's health shows at
 * a glance. Bots that are not starting, retrying, failed, or connected count
 * as stopped.
 */
export function BotFleetBar({
  summary,
}: {
  summary?: BotFleetSummary | undefined;
}) {
  const total = summary?.totalBots ?? 0;
  if (!summary || total === 0 || total === summary.onlineBots) return null;
  const shares: { state: BotDisplayState; count: number }[] = [
    { state: "connected", count: summary.onlineBots },
    { state: "starting", count: summary.startingBots },
    { state: "retrying", count: summary.retryingBots },
    { state: "failed", count: summary.failedBots },
  ];
  const active = shares.reduce((sum, share) => sum + share.count, 0);
  shares.push({ state: "stopped", count: Math.max(0, total - active) });

  return (
    <div
      aria-hidden="true"
      className="flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-muted"
    >
      {shares
        .filter((share) => share.count > 0)
        .map((share) => (
          <div
            key={share.state}
            className={cn(
              "grow-(--bot-share) basis-0",
              BOT_STATE_META[share.state].bar,
            )}
            // The share carries real fleet data, so it cannot be a class.
            style={{ "--bot-share": share.count }}
          />
        ))}
    </div>
  );
}
