import {
  BotIcon,
  PlugIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
} from "lucide-react";
import type { AuditLogTypeKey } from "@/lib/audit-log.ts";

export const AUDIT_LOG_TYPE_ICONS = {
  EXECUTE_COMMAND: SquareTerminalIcon,
  BOT_DESIRED_STATE_CHANGE: BotIcon,
  BOT_RESTART: RefreshCwIcon,
  PLUGIN_RPC: PlugIcon,
} as const satisfies Record<AuditLogTypeKey, unknown>;
