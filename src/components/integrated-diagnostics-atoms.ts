import { millisToIso } from "@/lib/clock.ts";
import { DateTime, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import type { DesktopIntegratedServerDiagnostics } from "@/lib/desktop-api.ts";
import { desktop } from "@/lib/desktop.ts";
import { ExternalCallError, externalCall } from "@/lib/external-call.ts";
import i18n from "@/lib/i18n";
import { stringifyJson } from "@/lib/json.ts";

const isoTime = (millis: number) => millisToIso(millis);

/** Reads the full diagnostics and formats them as a support report. */
const createReport = Effect.gen(function* () {
  const { logs, ...details }: DesktopIntegratedServerDiagnostics =
    yield* externalCall(() => desktop.integratedServer.getDiagnostics());
  const captured = yield* DateTime.now;
  return [
    "SoulFire integrated server diagnostics",
    `Client: ${APP_VERSION}`,
    `Captured: ${DateTime.formatIso(captured)}`,
    stringifyJson(details, { indent: true }),
    "",
    "Recent output (review for personal information before sharing):",
    ...logs.map(
      (log) => `${isoTime(log.timestamp)} [${log.source}] ${log.message}`,
    ),
  ].join("\n");
});

export const copyDiagnosticsReport = createReport.pipe(
  Effect.flatMap((report) =>
    externalCall(() => navigator.clipboard.writeText(report)),
  ),
  Effect.andThen(
    Effect.sync(() => {
      toast.success(i18n.t("common:integratedDiagnostics.copied"));
    }),
  ),
);

export const saveDiagnosticsReport = Effect.gen(function* () {
  const selected = yield* externalCall(() =>
    desktop.dialog.save({
      defaultPath: "soulfire-diagnostics.txt",
      filters: [{ name: "Text", extensions: ["txt"] }],
    }),
  );
  if (!selected) return;
  const report = yield* createReport;
  yield* externalCall(() => desktop.fs.writeTextFile(selected, report));
  yield* Effect.sync(() => {
    toast.success(i18n.t("common:integratedDiagnostics.saved"));
  });
});

export const captureThreadDump = externalCall(() =>
  desktop.integratedServer.captureThreadDump(),
);

export const selectJcmd = externalCall(() =>
  desktop.integratedServer.selectJcmd(),
).pipe(Effect.asVoid);

export const openThreadDump = (path: string) =>
  externalCall(() => desktop.shell.openPath(path)).pipe(
    Effect.flatMap((error) =>
      error
        ? Effect.fail(ExternalCallError.make({ message: error, cause: error }))
        : Effect.void,
    ),
  );

/**
 * Runs one diagnostics action, then refreshes the diagnostics. Only one
 * action runs at a time.
 */
export const diagnosticsActionAtom = Atom.fn(
  ({
    action,
    refetch,
  }: {
    readonly action: Effect.Effect<void, ExternalCallError>;
    readonly refetch: () => Promise<unknown>;
  }) => action.pipe(Effect.andThen(externalCall(refetch))),
);

/** Opens the local server data folder. A failure shows the reason. */
export const openIntegratedDataDirectoryAtom = Atom.fn(() =>
  externalCall(() => desktop.integratedServer.openDataDirectory()).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        toast.error(i18n.t("common:integratedDiagnostics.openDirectoryError"), {
          description: String(error.cause),
        });
      }),
    ),
  ),
);
