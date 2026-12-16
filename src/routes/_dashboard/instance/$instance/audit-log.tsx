import { forkApp } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { Effect } from "effect";
import {
  queryOptions,
  useQuery,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  CalendarIcon,
  ChevronDownIcon,
  FilterXIcon,
  HistoryIcon,
  LockIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { parseAsString, throttle, useQueryState, useQueryStates } from "nuqs";
import {
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AuditLogSentence,
  AuditLogTypeChip,
} from "@/components/audit-log/audit-log-entry-parts.tsx";
import { AUDIT_LOG_TYPE_ICONS } from "@/components/audit-log/audit-log-type-icons.ts";
import { AuditLogDetailPane } from "@/components/audit-log/audit-log-detail-pane.tsx";
import InstancePageLayout from "@/components/nav/instance/instance-page-layout.tsx";
import { Button } from "@/components/ui/button.tsx";
import { ButtonGroup } from "@/components/ui/button-group.tsx";
import { Calendar } from "@/components/ui/calendar.tsx";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover.tsx";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { Toggle } from "@/components/ui/toggle.tsx";
import { UserAvatar } from "@/components/user-avatar.tsx";
import { InstancePermission } from "@/generated/soulfire/common_pb";
import type { InstanceAuditLogResponse_AuditLogEntry } from "@/generated/soulfire/instance_pb";
import { useChangingData } from "@/hooks/use-changing-value.ts";
import { useMediaQuery } from "@/hooks/use-media-query.tsx";
import {
  AUDIT_LOG_TYPES,
  type AuditLogDay,
  type AuditLogFilter,
  type AuditLogTypeKey,
  auditLogEntryTime,
  auditLogSummary,
  countAuditLogTypes,
  failedPluginCallStatus,
  filterAuditLogByType,
  filterAuditLogByUserAndTime,
  formatLocalDay,
  groupAuditLogByDay,
  parseAuditLogDetails,
  parseLocalDay,
  relativeDay,
} from "@/lib/audit-log.ts";
import { instanceAuditLogQueryOptions } from "@/lib/audit-log-query.ts";
import { formatDate, formatShortTime } from "@/lib/format.ts";
import i18n from "@/lib/i18n";
import {
  auditLogFilterParsers,
  auditLogValidateSearch,
} from "@/lib/parsers.ts";
import { staticRouteChrome } from "@/lib/route-title.ts";
import { cn, hasInstancePermission } from "@/lib/utils.tsx";
import { millisToDate, nowDate } from "@/lib/clock.ts";
import { stringifyJson } from "@/lib/json.ts";

/// The log arrives whole. Render it in pages so long logs stay responsive.
const PAGE_SIZE = 50;
const SKELETON_ROWS = ["row-1", "row-2", "row-3", "row-4", "row-5", "row-6"];

export const Route = createFileRoute(
  "/_dashboard/instance/$instance/audit-log",
)({
  validateSearch: auditLogValidateSearch,
  beforeLoad: (props) => {
    const { instance } = props.params;
    const pageAuditLogQueryOptions = queryOptions({
      ...instanceAuditLogQueryOptions(instance),
      // The server returns the whole audit log on every request, so poll
      // rarely. Focus and the refresh button pick up new entries sooner.
      refetchInterval: 30_000,
      refetchOnWindowFocus: true,
    });
    return {
      auditLogQueryOptions: pageAuditLogQueryOptions,
      ...staticRouteChrome(() => i18n.t("common:pageName.audit-log"), {
        kind: "dynamic",
        name: "text-search",
      }),
    };
  },
  loader: (props) => {
    const { queryClient, instanceInfoQueryOptions, auditLogQueryOptions } =
      props.context;
    // Reading the audit log needs its own permission. Without it the request
    // always fails.
    forkApp(
      externalCall(() =>
        queryClient.ensureQueryData(instanceInfoQueryOptions),
      ).pipe(
        Effect.flatMap((instanceInfo) =>
          hasInstancePermission(
            instanceInfo,
            InstancePermission.READ_INSTANCE_AUDIT_LOGS,
          )
            ? externalCall(() =>
                queryClient.prefetchQuery(auditLogQueryOptions),
              )
            : Effect.void,
        ),
        Effect.catch(() =>
          Effect.logDebug("Could not prefetch the instance audit log"),
        ),
      ),
    );
  },
  component: AuditLog,
});

function TimelineSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-4 w-24" />
      <div className="flex flex-col divide-y rounded-lg border bg-card">
        {SKELETON_ROWS.map((id) => (
          <div key={id} className="flex items-start gap-3 p-3">
            <Skeleton shape="circle" className="size-7" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-48 max-w-full" />
              <Skeleton className="h-4 w-32" />
            </div>
            <Skeleton className="h-4 w-10" />
          </div>
        ))}
      </div>
    </div>
  );
}

function AuditLog() {
  const { t } = useTranslation("common");

  return (
    <InstancePageLayout
      extraCrumbs={[
        {
          id: "controls",
          content: t("breadcrumbs.controls"),
        },
      ]}
      pageName={t("pageName.audit-log")}
      pageDescription={t("pageDescription.audit-log")}
      loadingSkeleton={
        <div className="container flex size-full grow flex-col gap-4">
          <TimelineSkeleton />
        </div>
      }
    >
      <Content />
    </InstancePageLayout>
  );
}

function Content() {
  const { t } = useTranslation("common");
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  if (
    !hasInstancePermission(
      instanceInfo,
      InstancePermission.READ_INSTANCE_AUDIT_LOGS,
    )
  ) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LockIcon />
          </EmptyMedia>
          <EmptyTitle>{t("auditLog.noPermission.title")}</EmptyTitle>
          <EmptyDescription>
            {t("auditLog.noPermission.description")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return <AuditLogView />;
}

function AuditLogView() {
  const { t } = useTranslation("common");
  const { instance } = Route.useParams();
  const { auditLogQueryOptions } = Route.useRouteContext();
  const [filters, setFilters] = useQueryStates(auditLogFilterParsers, {
    clearOnDefault: true,
    shallow: true,
  });
  const [user, setUser] = useQueryState(
    "user",
    parseAsString.withDefault("").withOptions({
      clearOnDefault: true,
      shallow: true,
      limitUrlUpdates: throttle(300),
    }),
  );
  const [selectedId, setSelectedId] = useQueryState(
    "entry",
    parseAsString.withOptions({ shallow: true }),
  );
  // Wide screens show the details next to the timeline. Narrow ones use a sheet.
  const wide = useMediaQuery("(min-width: 64rem)");
  const select = useCallback(
    (entryId: string) => {
      void setSelectedId((current) => (current === entryId ? null : entryId));
    },
    [setSelectedId],
  );
  const close = useCallback(() => {
    void setSelectedId(null);
  }, [setSelectedId]);

  // Typing and filter clicks update the controls first. The timeline follows
  // without blocking input.
  const filter: AuditLogFilter = useDeferredValue(
    useMemo(
      () => ({
        user,
        types: filters.type,
        from: filters.from,
        to: filters.to,
      }),
      [user, filters.type, filters.from, filters.to],
    ),
  );
  const clearFilters = useCallback(() => {
    void setUser(null);
    void setFilters({ type: null, from: null, to: null });
  }, [setFilters, setUser]);

  const { data, refetch, isFetching } = useQuery(auditLogQueryOptions);
  const typeCounts = useMemo(
    () =>
      data
        ? countAuditLogTypes(
            filterAuditLogByUserAndTime(data.entry, {
              user,
              from: filters.from,
              to: filters.to,
            }),
          )
        : undefined,
    [data, user, filters.from, filters.to],
  );
  const toggleType = (type: AuditLogTypeKey, pressed: boolean) => {
    void setFilters((current) => ({
      type: pressed
        ? [...current.type, type]
        : current.type.filter((selected) => selected !== type),
    }));
  };

  return (
    <div className="container flex size-full grow flex-col gap-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <InputGroup className="max-w-sm min-w-56 flex-1">
            <InputGroupAddon>
              <SearchIcon className="text-muted-foreground" />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label={t("auditLog.searchUsers")}
              placeholder={t("auditLog.searchUsers")}
              value={user}
              onChange={(e) => void setUser(e.target.value)}
            />
          </InputGroup>
          <div className="flex items-center gap-2">
            <TimeRangeFilter
              from={filters.from}
              to={filters.to}
              onChange={(from, to) => void setFilters({ from, to })}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={isFetching}
              onClick={() => {
                void refetch();
              }}
            >
              <RefreshCwIcon
                data-icon="inline-start"
                className={cn(isFetching && "motion-safe:animate-spin")}
              />
              {t("auditLog.refresh")}
            </Button>
          </div>
        </div>
        <fieldset className="flex min-w-0 flex-wrap gap-1.5">
          <legend className="sr-only">{t("auditLog.typeFilter")}</legend>
          <Toggle
            variant="outline"
            size="sm"
            pressed={filters.type.length === 0}
            onPressedChange={(pressed) => {
              if (pressed) void setFilters({ type: null });
            }}
          >
            {t("auditLog.allTypes")}
          </Toggle>
          {AUDIT_LOG_TYPES.map((type) => {
            const Icon = AUDIT_LOG_TYPE_ICONS[type];
            return (
              <Toggle
                key={type}
                variant="outline"
                size="sm"
                pressed={filters.type.includes(type)}
                onPressedChange={(pressed) => {
                  toggleType(type, pressed);
                }}
              >
                <Icon data-icon="inline-start" />
                {t(`auditLog.types.${type}`)}
                {typeCounts && (
                  <span className="font-mono text-muted-foreground tabular-nums">
                    {typeCounts[type]}
                  </span>
                )}
              </Toggle>
            );
          })}
        </fieldset>
      </div>

      <div
        className={cn(
          "grid grid-cols-1 items-start gap-6",
          selectedId !== null &&
            wide &&
            "grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_26rem]",
        )}
      >
        <Suspense fallback={<TimelineSkeleton />}>
          <TimelineContainer
            filter={filter}
            selectedId={selectedId}
            onSelect={select}
            onClearFilters={clearFilters}
          />
        </Suspense>
        {selectedId !== null && wide && (
          <aside
            aria-label={t("auditLog.detail.title")}
            className="sticky top-0 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-lg border bg-card p-4"
          >
            <DetailPaneContainer
              instanceId={instance}
              entryId={selectedId}
              onClose={close}
            />
          </aside>
        )}
      </div>
      {!wide && (
        <Sheet
          open={selectedId !== null}
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <SheetContent className="w-full overflow-y-auto sm:max-w-md">
            <SheetHeader className="sr-only">
              <SheetTitle>{t("auditLog.detail.title")}</SheetTitle>
            </SheetHeader>
            <div className="p-4">
              {selectedId !== null && (
                <DetailPaneContainer
                  instanceId={instance}
                  entryId={selectedId}
                />
              )}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

function TimeRangeFilter({
  from,
  to,
  onChange,
}: {
  from: Date | null;
  to: Date | null;
  onChange: (from: Date | null, to: Date | null) => void;
}) {
  const { t } = useTranslation("common");
  const hasRange = from !== null || to !== null;
  const shortDate = { month: "short", year: undefined } as const;
  const label =
    from && to
      ? `${formatDate(from, shortDate)} - ${formatDate(to, shortDate)}`
      : formatDate(from ?? to ?? undefined, shortDate);

  return (
    <Popover>
      <ButtonGroup aria-label={t("auditLog.timeRange")}>
        <PopoverTrigger render={<Button variant="outline" size="sm" />}>
          <CalendarIcon data-icon="inline-start" />
          {hasRange ? label : t("auditLog.anyTime")}
          <ChevronDownIcon data-icon="inline-end" />
        </PopoverTrigger>
        {hasRange && (
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("auditLog.clearTimeRange")}
            onClick={() => {
              onChange(null, null);
            }}
          >
            <XIcon />
          </Button>
        )}
      </ButtonGroup>
      <PopoverContent
        aria-label={t("auditLog.timeRange")}
        className="w-auto p-0"
        align="start"
      >
        <Calendar
          autoFocus
          mode="range"
          selected={{ from: from ?? undefined, to: to ?? undefined }}
          onSelect={(range) => {
            onChange(range?.from ?? null, range?.to ?? null);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function DetailPaneContainer({
  instanceId,
  entryId,
  onClose,
}: {
  instanceId: string;
  entryId: string;
  onClose?: () => void;
}) {
  const { auditLogQueryOptions } = Route.useRouteContext();
  const { data, isPending } = useQuery(auditLogQueryOptions);
  if (isPending) return <Skeleton className="h-64 w-full" />;
  return (
    <AuditLogDetailPane
      instanceId={instanceId}
      entry={data?.entry.find((entry) => entry.id === entryId)}
      {...(onClose && { onClose })}
    />
  );
}

const TimelineContainer = memo(function TimelineContainer({
  filter,
  selectedId,
  onSelect,
  onClearFilters,
}: {
  filter: AuditLogFilter;
  selectedId: string | null;
  onSelect: (entryId: string) => void;
  onClearFilters: () => void;
}) {
  const { t } = useTranslation("common");
  const { auditLogQueryOptions } = Route.useRouteContext();
  const { data } = useSuspenseQuery(auditLogQueryOptions);
  const days = useMemo(
    () =>
      groupAuditLogByDay(
        filterAuditLogByType(
          filterAuditLogByUserAndTime(data.entry, filter),
          filter.types,
        ),
      ),
    [data, filter],
  );

  if (data.entry.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HistoryIcon />
          </EmptyMedia>
          <EmptyTitle>{t("auditLog.empty.title")}</EmptyTitle>
          <EmptyDescription>{t("auditLog.empty.description")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (days.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FilterXIcon />
          </EmptyMedia>
          <EmptyTitle>{t("auditLog.filteredEmpty.title")}</EmptyTitle>
          <EmptyDescription>
            {t("auditLog.filteredEmpty.description")}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onClearFilters}>
            {t("auditLog.filteredEmpty.clear")}
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <Timeline
      // A new filter starts again at the first page.
      key={stringifyJson(filter)}
      days={days}
      selectedId={selectedId}
      onSelect={onSelect}
    />
  );
});

function Timeline({
  days,
  selectedId,
  onSelect,
}: {
  days: AuditLogDay<InstanceAuditLogResponse_AuditLogEntry>[];
  selectedId: string | null;
  onSelect: (entryId: string) => void;
}) {
  const { t } = useTranslation("common");
  const [limit, setLimit] = useState(PAGE_SIZE);
  // Checked every minute, so "Today" moves on at midnight.
  const todayKey = useChangingData(() => formatLocalDay(nowDate()), 60_000);
  const now = parseLocalDay(todayKey) ?? millisToDate(0);
  const total = days.reduce((sum, day) => sum + day.entries.length, 0);

  // Cut the days down to the first `limit` entries.
  const visibleDays: typeof days = [];
  let remaining = limit;
  for (const day of days) {
    if (remaining <= 0) break;
    visibleDays.push({ ...day, entries: day.entries.slice(0, remaining) });
    remaining -= day.entries.length;
  }
  const shown = Math.min(limit, total);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {visibleDays.map((day) => {
        const relative = relativeDay(day.date, now);
        const fullDay = days.find((candidate) => candidate.key === day.key);
        return (
          <section
            key={day.key}
            aria-labelledby={`audit-day-${day.key}`}
            className="flex flex-col gap-2"
          >
            <h2
              id={`audit-day-${day.key}`}
              className="flex items-center gap-2 font-mono text-xs tracking-wider text-muted-foreground uppercase"
            >
              <span>
                {relative === "today"
                  ? t("auditLog.today")
                  : relative === "yesterday"
                    ? t("auditLog.yesterday")
                    : formatDate(day.date, {
                        weekday: "short",
                        month: "short",
                        year:
                          day.date.getFullYear() === now.getFullYear()
                            ? undefined
                            : "numeric",
                      })}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {t("auditLog.dayCount", {
                  count: fullDay?.entries.length ?? day.entries.length,
                })}
              </span>
            </h2>
            <ol className="flex flex-col divide-y overflow-hidden rounded-lg border bg-card">
              {day.entries.map((entry) => (
                <TimelineRow
                  key={entry.id}
                  entry={entry}
                  selected={entry.id === selectedId}
                  onSelect={onSelect}
                />
              ))}
            </ol>
          </section>
        );
      })}
      <div className="flex flex-col items-center gap-2 pb-4">
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {t("auditLog.showingCount", { shown, total })}
        </span>
        {shown < total && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLimit((current) => current + PAGE_SIZE);
            }}
          >
            {t("auditLog.showMore")}
          </Button>
        )}
      </div>
    </div>
  );
}

const TimelineRow = memo(function TimelineRow({
  entry,
  selected,
  onSelect,
}: {
  entry: InstanceAuditLogResponse_AuditLogEntry;
  selected: boolean;
  onSelect: (entryId: string) => void;
}) {
  const { t } = useTranslation("common");
  const details = parseAuditLogDetails(entry);
  const summary = auditLogSummary(details);
  const failedStatus = failedPluginCallStatus(details);
  const time = millisToDate(auditLogEntryTime(entry));
  const username = entry.user?.username || t("auditLog.unknownUser");

  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => {
          onSelect(entry.id);
        }}
        className={cn(
          "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
          selected && "bg-muted hover:bg-muted",
        )}
      >
        <UserAvatar
          username={username}
          email={entry.user?.email ?? ""}
          className="size-7"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm wrap-anywhere text-muted-foreground">
            <AuditLogSentence entry={entry} details={details} />
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <AuditLogTypeChip entry={entry} />
            {summary && (
              <code className="min-w-0 truncate font-mono text-xs text-foreground">
                {summary}
              </code>
            )}
            {failedStatus && (
              <span className="font-mono text-xs text-destructive">
                {failedStatus}
              </span>
            )}
          </div>
        </div>
        <time
          dateTime={time.toISOString()}
          title={formatDate(time, {
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })}
          className="pt-0.5 font-mono text-xs text-muted-foreground tabular-nums"
        >
          {formatShortTime(time)}
        </time>
      </button>
    </li>
  );
});
