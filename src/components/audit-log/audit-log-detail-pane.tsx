import { Link } from "@tanstack/react-router";
import { CopyIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button.tsx";
import { UserAvatar } from "@/components/user-avatar.tsx";
import type { InstanceAuditLogResponse_AuditLogEntry } from "@/generated/soulfire/instance_pb";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard.ts";
import {
  failedPluginCallStatus,
  parseAuditLogDetails,
} from "@/lib/audit-log.ts";
import { formatDate } from "@/lib/format.ts";
import { cn, timestampToDate } from "@/lib/utils.tsx";
import {
  AuditLogSentence,
  AuditLogTypeChip,
} from "./audit-log-entry-parts.tsx";

function Property({
  label,
  copyValue,
  children,
}: {
  label: string;
  /// Shows a copy button for this value when set.
  copyValue?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation("common");
  const copyToClipboard = useCopyToClipboard();
  return (
    <>
      <dt className="pt-0.5 font-mono text-xs tracking-wider text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-1 font-mono text-sm wrap-anywhere tabular-nums select-text">
          {children}
        </div>
        {copyValue !== undefined && copyValue !== "" && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("auditLog.detail.copyField", { field: label })}
            title={t("auditLog.detail.copyField", { field: label })}
            onClick={() => {
              void copyToClipboard(copyValue);
            }}
          >
            <CopyIcon />
          </Button>
        )}
      </dd>
    </>
  );
}

/// All fields of one audit log entry, shown next to the timeline.
export function AuditLogDetailPane({
  instanceId,
  entry,
  onClose,
}: {
  instanceId: string;
  entry: InstanceAuditLogResponse_AuditLogEntry | undefined;
  onClose?: () => void;
}) {
  const { t } = useTranslation("common");
  const copyToClipboard = useCopyToClipboard();

  const closeButton = onClose && (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={t("auditLog.detail.close")}
      onClick={onClose}
    >
      <XIcon />
    </Button>
  );

  if (!entry) {
    return (
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t("auditLog.detail.missing")}
        </p>
        {closeButton}
      </div>
    );
  }

  const details = parseAuditLogDetails(entry);
  const time = entry.timestamp ? timestampToDate(entry.timestamp) : undefined;
  const username = entry.user?.username || t("auditLog.unknownUser");

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <UserAvatar
          username={username}
          email={entry.user?.email ?? ""}
          className="size-10"
        />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <h2 className="text-base font-semibold wrap-anywhere text-muted-foreground">
            <AuditLogSentence entry={entry} details={details} />
          </h2>
          <AuditLogTypeChip entry={entry} />
        </div>
        {closeButton}
      </div>
      {details.kind === "command" && details.command !== "" && (
        <div className="flex flex-col gap-2">
          <pre className="overflow-x-auto rounded-md border bg-muted/50 px-3 py-2 font-mono text-sm whitespace-pre-wrap select-text">
            {details.command}
          </pre>
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void copyToClipboard(details.command);
              }}
            >
              <CopyIcon data-icon="inline-start" />
              {t("auditLog.detail.copyCommand")}
            </Button>
          </div>
        </div>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5">
        <Property label={t("auditLog.detail.user")}>{username}</Property>
        {entry.user?.email && (
          <Property
            label={t("auditLog.detail.email")}
            copyValue={entry.user.email}
          >
            {entry.user.email}
          </Property>
        )}
        {time && (
          <Property
            label={t("auditLog.detail.time")}
            copyValue={time.toISOString()}
          >
            <time dateTime={time.toISOString()}>
              {formatDate(time, {
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </time>
          </Property>
        )}
        {details.kind === "bots" && (
          <>
            {details.state !== "other" && (
              <Property label={t("auditLog.detail.state")}>
                {details.state === "running"
                  ? t("auditLog.detail.stateRunning")
                  : t("auditLog.detail.stateStopped")}
              </Property>
            )}
            <Property label={t("auditLog.detail.botCount")}>
              {details.count}
            </Property>
            {details.botIds.length > 0 && (
              <Property
                label={t("auditLog.detail.botIds")}
                copyValue={details.botIds.join("\n")}
              >
                <ul className="flex flex-col gap-1">
                  {details.botIds.map((botId) => (
                    <li key={botId}>
                      <Link
                        to="/instance/$instance/bot/$botId"
                        params={{ instance: instanceId, botId }}
                        className="underline-offset-4 hover:underline"
                      >
                        {botId}
                      </Link>
                    </li>
                  ))}
                  {details.truncated && (
                    <li className="text-muted-foreground">
                      {t("auditLog.detail.truncated")}
                    </li>
                  )}
                </ul>
              </Property>
            )}
          </>
        )}
        {details.kind === "pluginRpc" && (
          <>
            {details.pluginId && (
              <Property label={t("auditLog.detail.plugin")}>
                {details.pluginId}
              </Property>
            )}
            {details.service && (
              <Property
                label={t("auditLog.detail.service")}
                copyValue={details.service}
              >
                {details.service}
              </Property>
            )}
            {details.method && (
              <Property label={t("auditLog.detail.method")}>
                {details.method}
              </Property>
            )}
            {details.status && (
              <Property label={t("auditLog.detail.status")}>
                <span
                  className={cn(
                    failedPluginCallStatus(details) && "text-destructive",
                  )}
                >
                  {details.status}
                </span>
              </Property>
            )}
            {details.botId && (
              <Property
                label={t("auditLog.detail.botId")}
                copyValue={details.botId}
              >
                <Link
                  to="/instance/$instance/bot/$botId"
                  params={{ instance: instanceId, botId: details.botId }}
                  className="underline-offset-4 hover:underline"
                >
                  {details.botId}
                </Link>
              </Property>
            )}
            {details.taskId && (
              <Property
                label={t("auditLog.detail.taskId")}
                copyValue={details.taskId}
              >
                {details.taskId}
              </Property>
            )}
          </>
        )}
        {details.kind === "raw" && details.data !== "" && (
          <Property label={t("auditLog.detail.data")} copyValue={details.data}>
            {details.data}
          </Property>
        )}
        <Property label={t("auditLog.detail.entryId")} copyValue={entry.id}>
          {entry.id}
        </Property>
      </dl>
    </div>
  );
}
