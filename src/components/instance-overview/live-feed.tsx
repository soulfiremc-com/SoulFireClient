import { useAtomValue } from "@effect/atom-react";
import type { TFunction } from "i18next";
import { PauseIcon, PlayIcon } from "lucide-react";
import { memo, use, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
} from "@/components/ui/empty.tsx";
import { ScrollArea } from "@/components/ui/scroll-area.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { BotLifecycleKind } from "@/generated/soulfire/bot_live_pb";
import { toIntlLocale } from "@/lib/intl-locale.ts";
import { cn, isDemo } from "@/lib/utils.tsx";
import { demoFeedAtom, liveFeedAtom } from "./live-feed-atom.ts";
import type { FeedEntry } from "./live-feed-buffer.ts";

const FEED_COLUMNS =
  "grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[5.5rem_7.5rem_minmax(0,1fr)]";
/** A feed for one bot leaves out the bot column, since every row is that bot. */
const SINGLE_BOT_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)] gap-x-3 sm:grid-cols-[5.5rem_minmax(0,1fr)]";
type FeedFilter = "all" | "chat" | "lifecycle";
/** Limits the bot list in the tooltip of a line many bots received. */
const MAX_TITLE_BOTS = 20;

function lifecycleText(
  t: TFunction<"instance">,
  kind: BotLifecycleKind,
  message: string | undefined,
): string {
  switch (kind) {
    case BotLifecycleKind.BOT_LIFECYCLE_CONNECTING: {
      return t("overview.liveFeed.lifecycle.connecting");
    }
    case BotLifecycleKind.BOT_LIFECYCLE_CONNECTED: {
      return t("overview.liveFeed.lifecycle.connected");
    }
    case BotLifecycleKind.BOT_LIFECYCLE_SPAWNED: {
      return t("overview.liveFeed.lifecycle.spawned");
    }
    case BotLifecycleKind.BOT_LIFECYCLE_DIED: {
      return message
        ? t("overview.liveFeed.lifecycle.diedWithReason", { reason: message })
        : t("overview.liveFeed.lifecycle.died");
    }
    case BotLifecycleKind.BOT_LIFECYCLE_RESPAWNED: {
      return t("overview.liveFeed.lifecycle.respawned");
    }
    case BotLifecycleKind.BOT_LIFECYCLE_DISCONNECTED: {
      return message
        ? t("overview.liveFeed.lifecycle.disconnectedWithReason", {
            reason: message,
          })
        : t("overview.liveFeed.lifecycle.disconnected");
    }
    case BotLifecycleKind.BOT_LIFECYCLE_UNSPECIFIED:
    default: {
      return t("overview.liveFeed.lifecycle.unknown");
    }
  }
}

/** Rows only re-render when their entry changes, not on every new line. */
const FeedRow = memo(function FeedRow({
  entry,
  timeFormatter,
  showBot,
}: {
  entry: FeedEntry;
  timeFormatter: Intl.DateTimeFormat;
  showBot: boolean;
}) {
  const { t } = useTranslation("instance");
  const [firstBot = ""] = entry.botNames;
  const manyBots = entry.botNames.length > 1;
  return (
    <li className={showBot ? FEED_COLUMNS : SINGLE_BOT_COLUMNS}>
      <time
        dateTime={entry.timestamp.toISOString()}
        className="hidden text-xs/5 text-muted-foreground tabular-nums sm:block"
      >
        {timeFormatter.format(entry.timestamp)}
      </time>
      {showBot && (
        <span
          className="truncate font-medium text-primary"
          title={
            manyBots
              ? entry.botNames.slice(0, MAX_TITLE_BOTS).join(", ")
              : firstBot
          }
        >
          {manyBots
            ? t("overview.liveFeed.botCount", { count: entry.botNames.length })
            : firstBot || "-"}
        </span>
      )}
      <span
        className={cn(
          "min-w-0 pr-3 wrap-anywhere whitespace-pre-wrap",
          entry.kind === "lifecycle" && "text-muted-foreground",
        )}
      >
        {entry.kind === "chat" ? (
          <>
            {entry.senderName && (
              <span className="font-medium">{entry.senderName}: </span>
            )}
            {entry.text}
          </>
        ) : (
          lifecycleText(t, entry.lifecycleKind, entry.message)
        )}
      </span>
    </li>
  );
});

export function LiveFeed({
  instanceId,
  canWatch,
  botName,
  title,
}: {
  instanceId: string;
  canWatch: boolean;
  /** Shows only this bot's events, for the bot detail page. */
  botName?: string;
  title?: string;
}) {
  const { t, i18n } = useTranslation("instance");
  const transport = use(TransportContext);
  const { entries, reconnecting } = useAtomValue(
    !transport && canWatch && isDemo()
      ? demoFeedAtom(botName)
      : liveFeedAtom(canWatch ? transport : null, instanceId, botName),
  );
  const [pausedEntries, setPausedEntries] = useState<
    readonly FeedEntry[] | null
  >(null);
  const [filter, setFilter] = useState<FeedFilter>("all");
  const viewportRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const displayedEntries = pausedEntries ?? entries;
  const visibleEntries = useMemo(
    () =>
      filter === "all"
        ? displayedEntries
        : displayedEntries.filter((entry) => entry.kind === filter),
    [displayedEntries, filter],
  );
  const locale = toIntlLocale(i18n.resolvedLanguage);
  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }),
    [locale],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport && followingRef.current && pausedEntries === null)
      viewport.scrollTop = viewport.scrollHeight;
  }, [entries, pausedEntries, filter]);

  const showBot = botName === undefined;
  const showRows = canWatch && visibleEntries.length > 0;
  // "Following" is the normal state, so only a pause or reconnect gets a line.
  const status = !canWatch
    ? null
    : pausedEntries !== null
      ? t("overview.liveFeed.paused")
      : reconnecting
        ? t("overview.liveFeed.reconnecting")
        : null;

  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-labelledby="overview-feed-title"
    >
      <h3 id="overview-feed-title" className="text-base font-semibold">
        {title ?? t("overview.liveFeed.title")}
      </h3>
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:px-4">
          <ToggleGroup
            size="sm"
            spacing={1}
            value={[filter]}
            disabled={!canWatch}
            aria-label={t("overview.liveFeed.filterLabel")}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "all" || next === "chat" || next === "lifecycle") {
                followingRef.current = true;
                setFilter(next);
              }
            }}
          >
            <ToggleGroupItem value="all">
              {t("overview.liveFeed.filters.all")}
            </ToggleGroupItem>
            <ToggleGroupItem value="chat">
              {t("overview.liveFeed.filters.chat")}
            </ToggleGroupItem>
            <ToggleGroupItem value="lifecycle">
              {t("overview.liveFeed.filters.lifecycle")}
            </ToggleGroupItem>
          </ToggleGroup>
          {canWatch && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={pausedEntries !== null}
              onClick={() => {
                followingRef.current = true;
                setPausedEntries(pausedEntries === null ? entries : null);
              }}
            >
              {pausedEntries === null ? (
                <PauseIcon data-icon="inline-start" />
              ) : (
                <PlayIcon data-icon="inline-start" />
              )}
              <span>
                {t(
                  pausedEntries === null
                    ? "overview.liveFeed.pause"
                    : "overview.liveFeed.resume",
                )}
              </span>
            </Button>
          )}
        </div>
        {/* Column labels only help once there are rows to line up. */}
        {showRows && (
          <div className="px-3 pt-3 sm:px-4">
            <div
              className={cn(
                showBot ? FEED_COLUMNS : SINGLE_BOT_COLUMNS,
                "pr-3 text-xs text-muted-foreground",
              )}
              aria-hidden="true"
            >
              <span className="hidden sm:block">
                {t("overview.liveFeed.columns.time")}
              </span>
              {showBot && <span>{t("overview.liveFeed.columns.bot")}</span>}
              <span>{t("overview.liveFeed.columns.message")}</span>
            </div>
          </div>
        )}
        <ScrollArea
          viewportRef={viewportRef}
          // The same height empty or full, so the page does not jump when
          // the first line arrives.
          className="h-64"
          onScrollCapture={() => {
            const viewport = viewportRef.current;
            if (viewport)
              followingRef.current =
                viewport.scrollHeight -
                  viewport.scrollTop -
                  viewport.clientHeight <
                32;
          }}
        >
          {showRows ? (
            <ol
              aria-label={title ?? t("overview.liveFeed.title")}
              className="flex flex-col gap-3 px-3 py-4 text-sm sm:gap-4 sm:px-4"
            >
              {visibleEntries.map((entry) => (
                <FeedRow
                  key={entry.id}
                  entry={entry}
                  timeFormatter={timeFormatter}
                  showBot={showBot}
                />
              ))}
            </ol>
          ) : (
            <Empty className="h-full">
              <EmptyHeader>
                <EmptyDescription>
                  {t(
                    !canWatch
                      ? "overview.liveFeed.noPermission"
                      : displayedEntries.length > 0
                        ? "overview.liveFeed.emptyFilter"
                        : showBot
                          ? "overview.liveFeed.empty"
                          : "overview.liveFeed.emptyBot",
                  )}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </ScrollArea>
        {status && (
          <output className="block border-t px-3 py-2 text-xs text-muted-foreground sm:px-4">
            {status}
          </output>
        )}
      </div>
    </section>
  );
}
