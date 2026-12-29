import type { DesktopIntegratedServerDiagnostics } from "@/lib/desktop-api";

export type LauncherStartupStage = "prepare" | "start" | "connect";
type Operation =
  | NonNullable<DesktopIntegratedServerDiagnostics["operation"]>
  | "stop"
  | "prepare"
  | "sign-in";
export type StartupDiagnostics = Pick<
  DesktopIntegratedServerDiagnostics,
  | "operation"
  | "canResume"
  | "status"
  | "startedAt"
  | "processStartedAt"
  | "exitCode"
  | "error"
  | "logs"
>;

export type LauncherFailureKind =
  | "port-in-use"
  | "out-of-memory"
  | "java"
  | "storage"
  | "download"
  | "custom-jar"
  | "settings"
  | "sign-in"
  | "unknown";

/** Each anchor is shared by all translations of the recovery guide. */
export function launcherHelpUrl(kind: LauncherFailureKind, language: string) {
  const locale = language.split("-")[0]?.toLowerCase();
  const prefix =
    locale === "de" || locale === "pl" || locale === "ru" ? `/${locale}` : "";
  return `https://soulfiremc.com${prefix}/docs/troubleshooting/launcher#${kind}`;
}

/** Safe to show and count. The desktop error and logs never leave the classifier. */
export interface LauncherFailure {
  readonly stage: LauncherStartupStage;
  readonly operation: Operation;
  readonly kind: LauncherFailureKind;
  readonly retryable: boolean;
  readonly canResume?: boolean;
  readonly httpStatus?: number;
  readonly prepareMs?: number;
  readonly exitCode?: number;
}

export function getLauncherStartupStage(
  diagnostics:
    | Pick<StartupDiagnostics, "status" | "processStartedAt" | "operation">
    | undefined,
): LauncherStartupStage {
  if (!diagnostics) return "prepare";
  if (diagnostics.status === "running") return "connect";
  return diagnostics.processStartedAt !== null ||
    diagnostics.operation === "launch"
    ? "start"
    : "prepare";
}

const FAILURE_PATTERNS: readonly (readonly [LauncherFailureKind, RegExp])[] = [
  ["port-in-use", /address already in use|could not bind|port .*in use/iu],
  [
    "out-of-memory",
    /outofmemoryerror|could not reserve enough space|insufficient memory/iu,
  ],
  [
    "storage",
    /accessdeniedexception|readonlyfilesystemexception|disk is full|being used by another process|enospc|edquot|eacces|eperm|erofs|permission denied|access is denied|no space left on device|failed to read launcher settings/iu,
  ],
  [
    "custom-jar",
    /unable to access jarfile|invalid or corrupt jarfile|no custom server jar|custom .*jar (?:is|was|could not|not found)/iu,
  ],
  [
    "java",
    /unsatisfiedlinkerror|could not find or load main class|unrecognized vm option|could not create the java virtual machine|unsupportedclassversion|java (runtime|executable).*(not found|missing)|jvm argument .*is not allowed/iu,
  ],
  ["settings", /software rendering requires/iu],
  [
    "download",
    /incomplete download|invalid download range|failed to fetch (?:jvm|soulfire)|jvm metadata was incomplete|download (?:failed|interrupted|timed out)|(?:failed|unable) to download|checksum (?:verification failed|mismatch)|did not include a checksum|enotfound|econnreset|etimedout|network error|fetch failed|connection timed out/iu,
  ],
];

function classify(message: string, stage: LauncherStartupStage) {
  return FAILURE_PATTERNS.find(
    ([kind, pattern]) =>
      (kind !== "download" || stage === "prepare") && pattern.test(message),
  )?.[0];
}

/** Old desktop versions only provide a message and a log buffer. Prefer the
 * actual failure over earlier progress and never use a transfer to explain a Java exit. */
export function diagnoseLauncherFailure(
  diagnostics:
    | (Pick<StartupDiagnostics, "error" | "logs"> &
        Partial<Pick<StartupDiagnostics, "processStartedAt">>)
    | undefined,
  stage: LauncherStartupStage = "prepare",
): LauncherFailureKind {
  if (!diagnostics) return "unknown";
  const direct = classify(diagnostics.error ?? "", stage);
  if (direct) return direct;
  // The desktop already bounds this buffer. A Java trace can put hundreds
  // of frames between the cause and the exit message.
  for (let i = diagnostics.logs.length - 1; i >= 0; i--) {
    const log = diagnostics.logs[i];
    if (!log) continue;
    if (
      stage === "start" &&
      diagnostics.processStartedAt != null &&
      log.timestamp < diagnostics.processStartedAt
    )
      continue;
    const kind = classify(log.message, stage);
    if (kind) return kind;
  }
  return "unknown";
}

export function launcherFailure(
  step: "stop" | "run" | "sign-in",
  message: string,
  diagnostics?: StartupDiagnostics,
): LauncherFailure {
  const stage =
    step === "sign-in"
      ? "connect"
      : step === "stop"
        ? "prepare"
        : /java exited|exited with code|exited before startup/iu.test(message)
          ? "start"
          : getLauncherStartupStage(diagnostics);
  const kind =
    step === "sign-in"
      ? "sign-in"
      : diagnostics?.canResume === true
        ? "download"
        : (classify(message, stage) ??
          diagnoseLauncherFailure(diagnostics, stage));
  const operation =
    step !== "run"
      ? step
      : stage === "start"
        ? "launch"
        : kind === "settings" ||
            /failed to read launcher settings|no custom server jar/iu.test(
              message,
            )
          ? "settings"
          : (diagnostics?.operation ?? "prepare");
  const status =
    kind === "download"
      ? /download failed \(HTTP ([45]\d{2})\)/iu.exec(
          message || diagnostics?.error || "",
        )?.[1]
      : undefined;
  return {
    stage,
    operation,
    kind,
    retryable:
      kind === "download"
        ? !status ||
          status === "408" ||
          status === "429" ||
          Number(status) >= 500
        : kind === "unknown" || kind === "sign-in",
    ...(diagnostics?.canResume === true && { canResume: true }),
    ...(status ? { httpStatus: Number(status) } : {}),
    ...(diagnostics?.exitCode == null
      ? {}
      : { exitCode: diagnostics.exitCode }),
    ...(diagnostics?.startedAt == null || diagnostics.processStartedAt == null
      ? {}
      : {
          prepareMs: Math.max(
            0,
            diagnostics.processStartedAt - diagnostics.startedAt,
          ),
        }),
  };
}
