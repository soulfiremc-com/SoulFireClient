import { BOT_ATTENTION_ORDER, getBotDisplayState } from "@/lib/bot-fleet";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  DrumstickIcon,
  HeartIcon,
  WifiIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  BotContextMenu,
  BotStateBadge,
} from "@/components/instance-overview/bot-grid.tsx";
import { botDisplayName, withBotStatus } from "@/lib/bot-with-status.ts";
import { connectionPhaseMeta } from "@/components/instance-overview/connection-phase-meta.ts";
import { MinecraftHead } from "@/components/minecraft/minecraft-head.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { BotConnectionPhase } from "@/generated/soulfire/bot_pb";
import { InstancePermission } from "@/generated/soulfire/common_pb";
import { botStatusQueryOptions } from "@/lib/bot-status-query.ts";
import type { InstanceInfoQueryData } from "@/lib/types.ts";
import { hasInstancePermission } from "@/lib/utils.tsx";

export function BotListPreview({
  instanceInfo,
}: {
  instanceInfo: InstanceInfoQueryData;
}) {
  const { t } = useTranslation("instance");
  const { data, isPending, isError } = useQuery(
    botStatusQueryOptions(instanceInfo.id),
  );
  const statusMap = new Map(data?.bots.map((bot) => [bot.profileId, bot]));
  const accounts = instanceInfo.profile.accounts;
  const rank = (id: string) =>
    BOT_ATTENTION_ORDER.indexOf(getBotDisplayState(statusMap.get(id)));
  const preview = accounts
    .toSorted((a, b) => rank(a.profileId) - rank(b.profileId))
    .slice(0, 4);

  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-labelledby="overview-bots-title"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id="overview-bots-title" className="text-base font-semibold">
          {t("overview.bots.title")}{" "}
          <span className="ml-1 font-normal text-muted-foreground tabular-nums">
            {accounts.length}
          </span>
        </h3>
        <Button
          variant="ghost"
          size="sm"
          nativeButton={false}
          render={
            <Link
              to="/instance/$instance/bots"
              params={{ instance: instanceInfo.id }}
            />
          }
        >
          {t("overview.bots.viewAllShort")}
        </Button>
      </div>
      {accounts.length === 0 ? (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          {t("bots.noBots")}
        </p>
      ) : (
        <BotContextMenu
          instanceId={instanceInfo.id}
          canControl={hasInstancePermission(
            instanceInfo,
            InstancePermission.CONTROL_BOTS,
          )}
        >
          {(onContextMenu) => (
            <div className="rounded-lg border bg-card p-1">
              <ItemGroup>
                {preview.map((account) => {
                  const bot = statusMap.get(account.profileId);
                  const name = botDisplayName(account, bot);
                  const phase = connectionPhaseMeta(
                    bot?.connectionPhase ?? BotConnectionPhase.DISCONNECTED,
                  );
                  const live = bot?.isOnline ? bot.liveState : undefined;
                  const ping = phase.showPing ? bot?.pingMs : undefined;
                  return (
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ItemGroup from shadcn/ui renders a div with the list role, so its items cannot be li elements
                    <div key={account.profileId} role="listitem">
                      <Item
                        size="xs"
                        render={
                          <Link
                            to="/instance/$instance/bot/$botId"
                            params={{
                              instance: instanceInfo.id,
                              botId: account.profileId,
                            }}
                          />
                        }
                        aria-label={t("overview.bots.detailsFor", { name })}
                        onContextMenu={(event) => {
                          onContextMenu(event, withBotStatus(account, bot));
                        }}
                      >
                        <ItemMedia>
                          <MinecraftHead
                            skinTextureHash={bot?.liveState?.skinTextureHash}
                            name={name}
                            size={32}
                          />
                        </ItemMedia>
                        <ItemContent className="min-w-0">
                          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <ItemTitle title={name}>{name}</ItemTitle>
                            {isPending ? (
                              <Skeleton className="h-3 w-10" />
                            ) : isError && !data ? (
                              <span className="text-xs text-muted-foreground">
                                {t("overview.loadError")}
                              </span>
                            ) : (
                              <BotStateBadge
                                bot={{
                                  isOnline: bot?.isOnline ?? false,
                                  connectionPhase:
                                    bot?.connectionPhase ??
                                    BotConnectionPhase.DISCONNECTED,
                                  status: bot?.status,
                                }}
                              />
                            )}
                          </div>
                          {/* An offline bot has no vitals. Leave them out
                            instead of showing a row of dashes. */}
                          {isPending ? (
                            <Skeleton className="h-3 w-32" />
                          ) : (
                            (live !== undefined || ping !== undefined) && (
                              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                                {live && (
                                  <>
                                    <span
                                      className="flex items-center gap-1"
                                      title={t("bots.statsPanel.health")}
                                    >
                                      <HeartIcon
                                        aria-hidden="true"
                                        className="size-3 text-destructive"
                                      />
                                      <span className="sr-only">
                                        {t("bots.statsPanel.healthLabel")}{" "}
                                      </span>
                                      {`${Math.round(live.health)}/${Math.round(live.maxHealth === 0 ? 20 : live.maxHealth)}`}
                                    </span>
                                    <span
                                      className="flex items-center gap-1"
                                      title={t("bots.statsPanel.food")}
                                    >
                                      <DrumstickIcon
                                        aria-hidden="true"
                                        className="size-3 text-warning-emphasis"
                                      />
                                      <span className="sr-only">
                                        {t("bots.statsPanel.foodLabel")}{" "}
                                      </span>
                                      {`${live.foodLevel}/20`}
                                    </span>
                                  </>
                                )}
                                {ping !== undefined && (
                                  <span className="flex items-center gap-1">
                                    <WifiIcon
                                      aria-hidden="true"
                                      className="size-3"
                                    />
                                    {t("bots.connectionPhase.ping", {
                                      ms: ping,
                                    })}
                                  </span>
                                )}
                              </div>
                            )
                          )}
                        </ItemContent>
                        <ItemActions>
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="size-3.5 text-muted-foreground"
                          />
                        </ItemActions>
                      </Item>
                    </div>
                  );
                })}
              </ItemGroup>
            </div>
          )}
        </BotContextMenu>
      )}
    </section>
  );
}
