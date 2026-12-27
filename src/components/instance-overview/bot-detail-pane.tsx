import type { botListFilters } from "@/lib/parsers";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MinecraftHead } from "@/components/minecraft/minecraft-head.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import {
  InstancePermission,
  MinecraftAccountProto_AccountTypeProto,
} from "@/generated/soulfire/common_pb";
import { translateAccountType } from "@/lib/account-types.ts";
import { botStatusQueryOptions } from "@/lib/bot-status-query.ts";
import { botDisplayName, withBotStatus } from "@/lib/bot-with-status.ts";
import { formatDate, formatFixed, formatNumber } from "@/lib/format.ts";
import { getEnumKeyByValue, type InstanceInfoQueryData } from "@/lib/types.ts";
import { hasInstancePermission, timestampToDate } from "@/lib/utils.tsx";
import { BotContextMenu, BotStateBadge } from "./bot-grid.tsx";
import { LiveFeed } from "./live-feed.tsx";

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="pt-0.5 font-mono text-xs tracking-wider text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="min-w-0 font-mono text-sm wrap-break-word tabular-nums select-text">
        {children}
      </dd>
    </>
  );
}

function noop() {
  // Menu items close the dropdown on click by themselves.
}

/**
 * Key facts and recent activity of one bot, shown next to the bot list so
 * the list stays in view.
 */
export function BotDetailPane({
  instanceInfo,
  botId,
  filters,
  onClose,
}: {
  instanceInfo: InstanceInfoQueryData;
  botId: string;
  filters: ReturnType<typeof botListFilters>;
  onClose?: () => void;
}) {
  const { t } = useTranslation("instance");
  const { i18n } = useTranslation("common");
  const { data } = useQuery(botStatusQueryOptions(instanceInfo.id));
  const account = instanceInfo.profile.accounts.find(
    (candidate) => candidate.profileId === botId,
  );
  if (!account) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("bots.detail.missing")}
      </p>
    );
  }

  const entry = data?.bots.find((candidate) => candidate.profileId === botId);
  const bot = withBotStatus(account, entry);
  const name = botDisplayName(account, entry);
  const typeLabel = translateAccountType(
    i18n,
    getEnumKeyByValue(MinecraftAccountProto_AccountTypeProto, bot.type),
  );
  const updatedAt = entry?.status?.updatedAt;
  // The server sends zero when it has no change time.
  const since =
    updatedAt && updatedAt.seconds > 0n
      ? timestampToDate(updatedAt)
      : undefined;
  const live = bot.isOnline ? bot.liveState : undefined;
  const canControl = hasInstancePermission(
    instanceInfo,
    InstancePermission.CONTROL_BOTS,
  );
  const canWatch = hasInstancePermission(
    instanceInfo,
    InstancePermission.READ_BOT_INFO,
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <MinecraftHead
          skinTextureHash={bot.liveState?.skinTextureHash}
          size={48}
          name={name}
        />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <h2
            className="max-w-full truncate text-base font-semibold"
            title={name}
          >
            {name}
          </h2>
          <BotStateBadge bot={bot} />
        </div>
        {onClose && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("bots.detail.close")}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          nativeButton={false}
          render={
            <Link
              to="/instance/$instance/bot/$botId"
              params={{ instance: instanceInfo.id, botId }}
              search={filters}
            />
          }
        >
          <ExternalLinkIcon data-icon="inline-start" />
          {t("bots.detail.open")}
        </Button>
        <BotContextMenu
          filters={filters}
          instanceId={instanceInfo.id}
          canControl={canControl}
        >
          {(_onContextMenu, renderActions) => (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button size="sm" variant="outline" />}
              >
                <EllipsisIcon data-icon="inline-start" />
                {t("bots.detail.actions")}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuGroup>
                  {renderActions(bot, noop)}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </BotContextMenu>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5">
        {since && (
          <Property label={t("bots.detail.since")}>
            {formatDate(since, {
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </Property>
        )}
        <Property label={t("bots.detail.type")}>{typeLabel}</Property>
        {bot.isOnline && bot.pingMs !== undefined && (
          <Property label={t("bots.detail.ping")}>
            {t("bots.connectionPhase.ping", { ms: bot.pingMs })}
          </Property>
        )}
        {live && (
          <>
            <Property label={t("bots.detail.health")}>
              {formatNumber(live.health, { maximumFractionDigits: 1 })} /{" "}
              {formatNumber(live.maxHealth === 0 ? 20 : live.maxHealth, {
                maximumFractionDigits: 1,
              })}
            </Property>
            <Property label={t("bots.detail.food")}>
              {live.foodLevel} / 20
            </Property>
            <Property label={t("bots.detail.position")}>
              {t("bots.positionPanel.coordinates", {
                x: formatFixed(live.x, 1),
                y: formatFixed(live.y, 1),
                z: formatFixed(live.z, 1),
              })}
            </Property>
          </>
        )}
        {!bot.isOnline && bot.status?.lastError && (
          <Property label={t("bots.detail.lastError")}>
            <span className="text-xs text-muted-foreground">
              {bot.status.lastError}
            </span>
          </Property>
        )}
      </dl>
      <LiveFeed
        // A new bot starts a new feed instead of showing the last one's.
        key={`${instanceInfo.id}:${botId}`}
        instanceId={instanceInfo.id}
        canWatch={canWatch}
        botName={account.lastKnownName}
        title={t("bots.detail.activity")}
      />
    </div>
  );
}
