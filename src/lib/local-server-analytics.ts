import { randomId } from "@/lib/runtime.ts";
import type { DesktopIntegratedServerDiagnostics } from "@/lib/desktop-api";
import {
  type LauncherFailure,
  getLauncherStartupStage,
  type LauncherFailureKind,
  type LauncherStartupStage,
} from "@/lib/launcher-startup";

/** How the user began this startup attempt. */
export type LocalServerStartTrigger = "manual" | "retry" | "auto" | "welcome";

export type LocalServerStartEvent =
  | "local_server_start_requested"
  | "local_server_start_succeeded"
  | "local_server_start_failed"
  | "local_server_start_cancelled"
  | "local_server_start_abandoned";

export interface LocalServerStartContext {
  jar_source: "official" | "custom" | "missing" | "unavailable";
  custom_jvm_args: boolean;
}

export interface LocalServerStartProperties extends LocalServerStartContext {
  trigger: LocalServerStartTrigger;
  /** 1 for the first attempt, counting up while attempts keep failing. */
  attempt: number;
  attempt_id: string;
  duration_ms?: number;
  /** Time spent checking and downloading the server and Java runtime. */
  prepare_ms?: number;
  stage?: LauncherStartupStage;
  failure_kind?: LauncherFailureKind;
  operation?: LauncherFailure["operation"];
  retryable?: boolean;
  exit_code?: number;
  http_status?: number;
}

type Diagnostics = Pick<
  DesktopIntegratedServerDiagnostics,
  "status" | "startedAt" | "processStartedAt" | "exitCode" | "error" | "logs"
>;

interface Attempt extends LocalServerStartContext {
  trigger: LocalServerStartTrigger;
  attempt: number;
  attempt_id: string;
  startedAt: number;
}

function timing(diagnostics: Diagnostics | undefined) {
  if (diagnostics?.startedAt == null || diagnostics.processStartedAt == null) {
    return {};
  }
  return {
    prepare_ms: Math.max(
      0,
      diagnostics.processStartedAt - diagnostics.startedAt,
    ),
  };
}

/**
 * Reports each local server startup and how it ended. Events carry timings,
 * the stage, and a failure category, never log text or file paths.
 */
export function createLocalServerStartTracker({
  capture,
  now = Date.now,
  makeId = randomId,
}: {
  capture: (
    event: LocalServerStartEvent,
    properties: LocalServerStartProperties,
  ) => void;
  now?: () => number;
  makeId?: () => string;
}) {
  let failedInARow = 0;
  let current: Attempt | null = null;

  function base(attempt: Attempt): LocalServerStartProperties {
    return {
      trigger: attempt.trigger,
      attempt: attempt.attempt,
      attempt_id: attempt.attempt_id,
      jar_source: attempt.jar_source,
      custom_jvm_args: attempt.custom_jvm_args,
      duration_ms: now() - attempt.startedAt,
    };
  }

  /** Ends the current attempt and returns it, or null if none runs. */
  function take() {
    const attempt = current;
    current = null;
    return attempt;
  }

  return {
    get running() {
      return current !== null;
    },
    begin: (
      trigger: LocalServerStartTrigger,
      context: LocalServerStartContext,
    ) => {
      if (current) return;
      current = {
        ...context,
        attempt_id: makeId(),
        trigger,
        attempt: failedInARow + 1,
        startedAt: now(),
      };
      const { duration_ms: _, ...properties } = base(current);
      capture("local_server_start_requested", properties);
    },
    succeed: (diagnostics?: Diagnostics) => {
      const attempt = take();
      if (!attempt) return;
      failedInARow = 0;
      capture("local_server_start_succeeded", {
        ...base(attempt),
        ...timing(diagnostics),
      });
    },
    /** Count the same decision the launcher shows. No error text crosses this boundary. */
    fail: (failure: LauncherFailure) => {
      const attempt = take();
      if (!attempt) return;
      failedInARow += 1;
      capture("local_server_start_failed", {
        ...base(attempt),
        stage: failure.stage,
        operation: failure.operation,
        failure_kind: failure.kind,
        retryable: failure.retryable,
        ...(failure.httpStatus === undefined
          ? {}
          : { http_status: failure.httpStatus }),
        ...(failure.prepareMs === undefined
          ? {}
          : { prepare_ms: failure.prepareMs }),
        ...(failure.exitCode === undefined
          ? {}
          : { exit_code: failure.exitCode }),
      });
    },
    /** The user pressed Cancel. */
    cancel: (diagnostics?: Diagnostics) => {
      const attempt = take();
      if (!attempt) return;
      capture("local_server_start_cancelled", {
        ...base(attempt),
        ...timing(diagnostics),
        stage: getLauncherStartupStage(diagnostics),
      });
    },
    /** The window closed while the server was still starting. */
    abandon: (diagnostics?: Diagnostics) => {
      const attempt = take();
      if (!attempt) return;
      capture("local_server_start_abandoned", {
        ...base(attempt),
        ...timing(diagnostics),
        stage: getLauncherStartupStage(diagnostics),
      });
    },
  };
}

export type LocalServerStartTracker = ReturnType<
  typeof createLocalServerStartTracker
>;
