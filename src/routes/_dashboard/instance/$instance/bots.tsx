import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import {
  parseAsString,
  parseAsStringLiteral,
  throttle,
  useQueryState,
} from "nuqs";
import { memo, Suspense, useCallback, useDeferredValue, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  BotCardSkeleton,
  BotGrid,
} from "@/components/instance-overview/bot-grid.tsx";
import { BotDetailPane } from "@/components/instance-overview/bot-detail-pane.tsx";
import InstancePageLayout from "@/components/nav/instance/instance-page-layout.tsx";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { useMediaQuery } from "@/hooks/use-media-query.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group.tsx";
import { botStatusQueryOptions } from "@/lib/bot-status-query.ts";
import i18n from "@/lib/i18n";
import {
  BOT_DISPLAY_STATES,
  type BotDisplayState,
  countBotFleet,
} from "@/lib/bot-fleet.ts";
import { botListValidateSearch, botListFilters } from "@/lib/parsers.ts";
import { staticRouteChrome } from "@/lib/route-title.ts";
import { isOneOf } from "@/lib/is-one-of";
import { cn } from "@/lib/utils.tsx";

const BOT_SKELETON_IDS = [
  "bot-1",
  "bot-2",
  "bot-3",
  "bot-4",
  "bot-5",
  "bot-6",
  "bot-7",
  "bot-8",
] as const;

export const Route = createFileRoute("/_dashboard/instance/$instance/bots")({
  validateSearch: botListValidateSearch,
  beforeLoad: (props) => {
    const { instance } = props.params;
    return {
      botStatusQueryOptions: botStatusQueryOptions(instance),
      ...staticRouteChrome(() => i18n.t("common:pageName.bots"), {
        kind: "dynamic",
        name: "users",
      }),
    };
  },
  loader: (props) => {
    void props.context.queryClient.prefetchQuery(
      props.context.botStatusQueryOptions,
    );
  },
  component: Bots,
});

function BotGridSkeleton() {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-3 @6xl:grid-cols-4">
        {BOT_SKELETON_IDS.map((id) => (
          <BotCardSkeleton key={id} />
        ))}
      </div>
    </div>
  );
}

function Bots() {
  const { t } = useTranslation("common");

  return (
    <InstancePageLayout
      extraCrumbs={[{ id: "controls", content: t("breadcrumbs.controls") }]}
      pageName={t("pageName.bots")}
      pageDescription={t("pageDescription.bots")}
      loadingSkeleton={
        <div className="container flex size-full grow flex-col gap-4">
          <BotGridSkeleton />
        </div>
      }
    >
      <Content />
    </InstancePageLayout>
  );
}

function Content() {
  const { t } = useTranslation("instance");
  const [search, setSearch] = useQueryState(
    "search",
    parseAsString.withDefault("").withOptions({
      clearOnDefault: true,
      shallow: true,
      limitUrlUpdates: throttle(300),
    }),
  );

  const [status, setStatus] = useQueryState(
    "status",
    parseAsStringLiteral(BOT_DISPLAY_STATES).withOptions({ shallow: true }),
  );
  // Typing and filter clicks update the controls first. The grid follows
  // without blocking input and keeps its old cards until the new ones load.
  const deferredSearch = useDeferredValue(search);
  const deferredStatus = useDeferredValue(status);
  const counts = useFleetCounts();
  const [selectedId, setSelectedId] = useQueryState(
    "bot",
    parseAsString.withOptions({ shallow: true }),
  );
  // Wide screens show the details next to the list. Narrow ones use a sheet.
  const wide = useMediaQuery("(min-width: 64rem)");
  const select = useCallback(
    (botId: string) => {
      void setSelectedId((current) => (current === botId ? null : botId));
    },
    [setSelectedId],
  );
  const close = useCallback(() => {
    void setSelectedId(null);
  }, [setSelectedId]);

  return (
    <div className="container flex size-full grow flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <InputGroup className="max-w-sm min-w-56 flex-1">
          <InputGroupAddon>
            <SearchIcon className="text-muted-foreground" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={t("bots.searchPlaceholder")}
            placeholder={t("bots.searchPlaceholder")}
            value={search}
            onChange={(e) => void setSearch(e.target.value)}
          />
        </InputGroup>
        {/* Scroll the segmented filter on narrow screens instead of wrapping it. */}
        <div className="-m-1 overflow-x-auto p-1">
          <ToggleGroup
            aria-label={t("bots.filterLabel")}
            variant="outline"
            size="sm"
            value={[status ?? "all"]}
            onValueChange={(value) => {
              const next = value[0];
              if (next === "all") {
                void setStatus(null);
              } else if (isOneOf(next, BOT_DISPLAY_STATES)) {
                void setStatus(next);
              }
            }}
          >
            <ToggleGroupItem value="all">
              {t("bots.filterAll")}
              <FilterCount count={counts?.total} />
            </ToggleGroupItem>
            {BOT_DISPLAY_STATES.filter(
              (state) => state === status || counts?.[state] !== 0,
            ).map((state) => (
              <ToggleGroupItem key={state} value={state}>
                {t(`bots.displayState.${state}`)}
                <FilterCount count={counts?.[state]} />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>

      <div
        className={cn(
          "grid grid-cols-1 items-start gap-6",
          selectedId !== null &&
            wide &&
            "grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_26rem]",
        )}
      >
        <Suspense fallback={<BotGridSkeleton />}>
          <BotGridContainer
            search={deferredSearch}
            status={deferredStatus}
            selectedId={selectedId}
            onSelect={select}
          />
        </Suspense>
        {selectedId !== null && wide && (
          <aside
            aria-label={t("bots.detail.title")}
            className="sticky top-0 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-lg border bg-card p-4"
          >
            <Suspense fallback={<Skeleton className="h-64 w-full" />}>
              <DetailPaneContainer
                filters={botListFilters(search, status)}
                botId={selectedId}
                onClose={close}
              />
            </Suspense>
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
              <SheetTitle>{t("bots.detail.title")}</SheetTitle>
            </SheetHeader>
            <div className="p-4">
              {selectedId !== null && (
                <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                  <DetailPaneContainer
                    filters={botListFilters(search, status)}
                    botId={selectedId}
                  />
                </Suspense>
              )}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

function DetailPaneContainer({
  filters,
  botId,
  onClose,
}: {
  botId: string;
  filters: ReturnType<typeof botListFilters>;
  onClose?: () => void;
}) {
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  return (
    <BotDetailPane
      filters={filters}
      instanceInfo={instanceInfo}
      botId={botId}
      {...(onClose && { onClose })}
    />
  );
}

/// Counts bots per state for the filter. Accounts without a status entry are stopped.
function useFleetCounts() {
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const { instance } = Route.useParams();
  const { data: instanceInfo } = useQuery(instanceInfoQueryOptions);
  const { data: botStatus } = useQuery(botStatusQueryOptions(instance));
  return useMemo(() => {
    if (!instanceInfo || !botStatus) return undefined;
    const statusById = new Map(
      botStatus.bots.map((bot) => [bot.profileId, bot]),
    );
    return countBotFleet(
      instanceInfo.profile.accounts.map((account) =>
        statusById.get(account.profileId),
      ),
    );
  }, [instanceInfo, botStatus]);
}

function FilterCount({ count }: { count: number | undefined }) {
  if (count === undefined) return null;
  return <span className="text-muted-foreground tabular-nums">{count}</span>;
}

const BotGridContainer = memo(function BotGridContainer({
  search,
  status,
  selectedId,
  onSelect,
}: {
  search: string;
  status: BotDisplayState | null;
  selectedId: string | null;
  onSelect: (botId: string) => void;
}) {
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  return (
    <div className="flex min-w-0 flex-col">
      <BotGrid
        instanceInfo={instanceInfo}
        search={search}
        status={status}
        selectedId={selectedId}
        onSelect={onSelect}
      />
    </div>
  );
});
