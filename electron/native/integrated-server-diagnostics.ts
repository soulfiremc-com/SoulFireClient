import { type ChildProcess, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { App } from "electron";
import { Clock, Effect, Fiber, Schema } from "effect";
import type { DesktopIntegratedServerDiagnosticsUpdate } from "../../src/lib/desktop-api";
import { getAppLocalDataDir } from "./app-paths";
import {
  appendIntegratedLog,
  IntegratedServerError,
  attemptMainProcessCall as step,
  type IntegratedServerState,
} from "./integrated-server-process";

// oxlint-disable-next-line typescript/strict-void-return -- promisify reads the result from the execFile callback, not from the returned ChildProcess
const executeFile = promisify(execFile);

export const validateJcmd = Effect.fn("validateJcmd")(function* (
  executable: string,
) {
  if (
    path.basename(executable).toLowerCase() !==
    (process.platform === "win32" ? "jcmd.exe" : "jcmd")
  ) {
    return yield* IntegratedServerError.make({
      message: "Choose the jcmd executable from a JDK 25 bin directory.",
    });
  }
  yield* step(() => access(executable, constants.X_OK));
  const result = yield* step(() =>
    executeFile(executable, ["-J-version"], {
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 64 * 1024,
    }),
  );
  if (!/version "25(?:[.\-+"])/u.test(`${result.stdout}\n${result.stderr}`)) {
    return yield* IntegratedServerError.make({
      message:
        "Thread dumps require jcmd from JDK 25 to match the integrated server.",
    });
  }
  return undefined;
});

// Read the environment directly: Windows names PATH "Path", and only
// process.env looks names up without regard to case there.
function jcmdSearchDirectories(javaPath: string | null) {
  return [
    javaPath ? path.dirname(javaPath) : null,
    process.env["JAVA_HOME"]
      ? path.join(process.env["JAVA_HOME"], "bin")
      : null,
    ...(process.env["PATH"] ?? "").split(path.delimiter).filter(Boolean),
  ];
}

const findJcmd = Effect.fn("findJcmd")(function* (
  state: IntegratedServerState,
) {
  const name = process.platform === "win32" ? "jcmd.exe" : "jcmd";
  const directories = jcmdSearchDirectories(state.diagnostics.javaPath);
  for (const directory of new Set(directories)) {
    if (!directory) continue;
    const candidate = path.join(directory, name);
    // A missing or incompatible JDK must not block the other diagnostics.
    const valid = yield* validateJcmd(candidate).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (valid) return candidate;
  }
  return null;
});

export function integratedDataDirectory(
  app: App,
  state: IntegratedServerState,
): string {
  return state.diagnostics.dataDirectory || getAppLocalDataDir(app);
}

/**
 * Gives the diagnostics for the renderer and starts the jcmd search in the
 * background when it has not run yet.
 */
export const getIntegratedDiagnostics = Effect.fn("getIntegratedDiagnostics")(
  function* (app: App, state: IntegratedServerState, afterLogId?: unknown) {
    if (state.jcmdPath === undefined && !state.jcmdSearch) {
      state.jcmdSearch = yield* Effect.forkDetach(
        findJcmd(state).pipe(
          Effect.tap((executable) =>
            Effect.sync(() => {
              state.jcmdPath ??= executable;
            }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              state.jcmdSearch = null;
            }),
          ),
          Effect.asVoid,
        ),
      );
    }
    const { logs } = state.diagnostics;
    // Send only new lines while the caller still has the line it last saw.
    // A new startup clears the logs, so the caller then gets the full list.
    const lastSeen =
      typeof afterLogId === "number"
        ? logs.findIndex((log) => log.id === afterLogId)
        : -1;
    const update: DesktopIntegratedServerDiagnosticsUpdate = {
      ...state.diagnostics,
      dataDirectory: integratedDataDirectory(app, state),
      jcmdPath: state.jcmdPath ?? null,
      logs: lastSeen === -1 ? logs : logs.slice(lastSeen + 1),
      logsAfter: lastSeen === -1 ? null : (logs[lastSeen]?.id ?? null),
      firstLogId: logs[0]?.id ?? null,
    };
    return update;
  },
);

function isProcessRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

const encodeJsonString = Schema.encodeEffect(
  Schema.fromJsonString(Schema.String),
);

export const captureIntegratedThreadDump = Effect.fn(
  "captureIntegratedThreadDump",
)(function* (app: App, state: IntegratedServerState) {
  const child = state.child;
  if (!child?.pid || !isProcessRunning(child)) {
    return yield* IntegratedServerError.make({
      message: "The integrated Java process is not running.",
    });
  }
  const { pid } = child;
  // Starts the jcmd search when it has not run yet.
  yield* getIntegratedDiagnostics(app, state);
  if (state.jcmdSearch) yield* Fiber.await(state.jcmdSearch);
  const jcmdPath = state.jcmdPath;
  if (!jcmdPath)
    return yield* IntegratedServerError.make({
      message:
        "Choose jcmd from a JDK 25 installation first. The bundled Java runtime does not include it.",
    });

  const directory = path.join(
    integratedDataDirectory(app, state),
    "diagnostics",
  );
  yield* step(() => mkdir(directory, { recursive: true }));
  const filePath = path.join(
    directory,
    `threads-${yield* Clock.currentTimeMillis}-${randomUUID().slice(0, 8)}.txt`,
  );
  // The process can exit while the search and the directory setup run.
  if (state.child !== child || !isProcessRunning(child)) {
    return yield* IntegratedServerError.make({
      message: "The Java process exited before the thread dump could start.",
    });
  }
  return yield* Effect.gen(function* () {
    // jcmd parses the diagnostic command itself, so quote the filename too.
    const quotedPath = yield* encodeJsonString(
      process.platform === "win32" ? filePath.split("\\").join("/") : filePath,
    ).pipe(Effect.orDie);
    const result = yield* step(() =>
      executeFile(
        jcmdPath,
        [String(pid), "Thread.dump_to_file", "-format=plain", quotedPath],
        {
          timeout: 15_000,
          killSignal: "SIGKILL",
          windowsHide: true,
          maxBuffer: 1024 * 1024,
        },
      ),
    );
    const file = yield* step(() => stat(filePath)).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (!file?.size)
      return yield* IntegratedServerError.make({
        message:
          result.stderr.trim() ||
          result.stdout.trim() ||
          "Java did not write a thread dump.",
      });
    appendIntegratedLog(state, `Thread dump saved to ${filePath}`);
    return filePath;
  }).pipe(
    Effect.mapError((error) => {
      const cause = Schema.is(IntegratedServerError)(error)
        ? error
        : error.cause;
      const message = cause instanceof Error ? cause.message : String(cause);
      return IntegratedServerError.make({
        message: `Could not capture the thread dump. Java may not be responding to diagnostic commands. ${message}`,
      });
    }),
  );
});
