import { CircleHelpIcon } from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge.tsx";
import type { InstanceAuditLogResponse_AuditLogEntry } from "@/generated/soulfire/instance_pb";
import { type AuditLogDetails, auditLogTypeKey } from "@/lib/audit-log.ts";
import { AUDIT_LOG_TYPE_ICONS } from "./audit-log-type-icons.ts";

const USER_COMPONENTS = {
  user: <span className="font-medium text-foreground" />,
};

/// A short chip with the icon and name of an entry type.
export function AuditLogTypeChip({
  entry,
}: {
  entry: Pick<InstanceAuditLogResponse_AuditLogEntry, "type">;
}) {
  const { t } = useTranslation("common");
  const key = auditLogTypeKey(entry.type);
  const Icon = key ? AUDIT_LOG_TYPE_ICONS[key] : CircleHelpIcon;
  return (
    <Badge variant="outline">
      <Icon aria-hidden="true" />
      {key ? t(`auditLog.types.${key}`) : t("auditLog.unknownType")}
    </Badge>
  );
}

/// Who did what, as one sentence such as "root ran a command".
export function AuditLogSentence({
  entry,
  details,
}: {
  entry: Pick<InstanceAuditLogResponse_AuditLogEntry, "type" | "user">;
  details: AuditLogDetails;
}) {
  const { t } = useTranslation("common");
  const user = entry.user?.username || t("auditLog.unknownUser");
  const type = auditLogTypeKey(entry.type);

  if (type === "EXECUTE_COMMAND") {
    return (
      <Trans
        i18nKey="auditLog.sentence.command"
        values={{ user }}
        components={USER_COMPONENTS}
      />
    );
  }
  if (type === "PLUGIN_RPC") {
    return (
      <Trans
        i18nKey="auditLog.sentence.pluginRpc"
        values={{ user }}
        components={USER_COMPONENTS}
      />
    );
  }
  if (type === "BOT_RESTART") {
    return details.kind === "bots" ? (
      <Trans
        i18nKey="auditLog.sentence.restarted"
        count={details.count}
        values={{ user }}
        components={USER_COMPONENTS}
      />
    ) : (
      <Trans
        i18nKey="auditLog.sentence.restartedBots"
        values={{ user }}
        components={USER_COMPONENTS}
      />
    );
  }
  if (type === "BOT_DESIRED_STATE_CHANGE") {
    if (details.kind === "bots" && details.state === "running") {
      return (
        <Trans
          i18nKey="auditLog.sentence.started"
          count={details.count}
          values={{ user }}
          components={USER_COMPONENTS}
        />
      );
    }
    if (details.kind === "bots" && details.state === "stopped") {
      return (
        <Trans
          i18nKey="auditLog.sentence.stopped"
          count={details.count}
          values={{ user }}
          components={USER_COMPONENTS}
        />
      );
    }
    return (
      <Trans
        i18nKey="auditLog.sentence.changedState"
        values={{ user }}
        components={USER_COMPONENTS}
      />
    );
  }
  return (
    <Trans
      i18nKey="auditLog.sentence.unknown"
      values={{ user }}
      components={USER_COMPONENTS}
    />
  );
}
