import type { App } from "electron";
import { Clock, Effect, Fiber, FileSystem, Path, Random, Schema } from "effect";
import type { DesktopIntegratedServerDiagnosticsUpdate } from "../../src/lib/desktop-api";
import { getAppLocalDataDir } from "./app-paths";
import { execFile } from "./exec-file";
import {
  appendIntegratedLog,
  type IntegratedProcess,
  IntegratedServerError,
  type IntegratedServerState,
  MainProcessCallError,
  originalError,
} from "./integrated-server-process";

const step = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.mapError(effect, (cause) => MainProcessCallError.make({ cause }));

export const validateJcmd = Effect.fn("validateJcmd")(function* (
  executable: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (
    path.basename(executable).toLowerCase() !==
    (process.platform === "win32" ? "jcmd.exe" : "jcmd")
  ) {
    return yield* IntegratedServerError.make({
      message: "Choose the jcmd executable from a JDK 25 bin directory.",
    });
  }
  // A file that cannot be run fails when jcmd starts below.
  yield* step(fs.access(executable));
  const result = yield* execFile(executable, ["-J-version"], {
    timeoutMs: 5000,
    windowsHide: true,
    maxBuffer: 64 * 1024,
  });
  if (!/version "25(?:[.\-+"])/u.test(`${result.stdout}\n${result.stderr}`)) {
    return yield* IntegratedServerError.make({
      message:
        "Thread dumps require jcmd from JDK 25 to match the integrated server.",
    });
  }
  return undefined;
});

// Read the environment directly: Windows names PATH "Path" and may spell
// JAVA_HOME in any case, and only process.env looks names up without regard
// to case there.
function environmentVariable(name: string) {
  // oxlint-disable-next-line effecttsgo/process-env -- Config copies the environment into a case-sensitive record, so it misses these names on Windows.
  return process.env[name];
}

function jcmdSearchDirectories(path: Path.Path, javaPath: string | null) {
  const javaHome = environmentVariable("JAVA_HOME");
  return [
    javaPath ? path.dirname(javaPath) : null,
    javaHome ? path.join(javaHome, "bin") : null,
    // Effect's Path has no delimiter. Node uses these PATH separators.
    ...(environmentVariable("PATH") ?? "")
      .split(process.platform === "win32" ? ";" : ":")
      .filter(Boolean),
  ];
}

const findJcmd = Effect.fn("findJcmd")(function* (
  state: IntegratedServerState,
) {
  const path = yield* Path.Path;
  const name = process.platform === "win32" ? "jcmd.exe" : "jcmd";
  const directories = jcmdSearchDirectories(path, state.diagnostics.javaPath);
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
  path: Path.Path,
  app: App,
  state: IntegratedServerState,
): string {
  return state.diagnostics.dataDirectory || getAppLocalDataDir(path, app);
}

/**
 * Gives the diagnostics for the renderer and starts the jcmd search in the
 * background when it has not run yet.
 */
export const getIntegratedDiagnostics = Effect.fn("getIntegratedDiagnostics")(
  function* (app: App, state: IntegratedServerState, afterLogId?: unknown) {
    const path = yield* Path.Path;
    if (state.jcmdPath === undefined && !state.jcmdSearch) {
      const lifetime = yield* state.scope;
      state.jcmdSearch = yield* Effect.forkIn(lifetime)(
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
      dataDirectory: integratedDataDirectory(path, app, state),
      jcmdPath: state.jcmdPath ?? null,
      logs: lastSeen === -1 ? logs : logs.slice(lastSeen + 1),
      logsAfter: lastSeen === -1 ? null : (logs[lastSeen]?.id ?? null),
      firstLogId: logs[0]?.id ?? null,
    };
    return update;
  },
);

// Reads the flag again after other fibers had a chance to change it.
const isRunning = (child: IntegratedProcess) => child.running;

const encodeJsonString = Schema.encodeEffect(
  Schema.fromJsonString(Schema.String),
);

export const captureIntegratedThreadDump = Effect.fn(
  "captureIntegratedThreadDump",
)(function* (app: App, state: IntegratedServerState) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const child = state.child;
  if (!child?.running) {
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
    integratedDataDirectory(path, app, state),
    "diagnostics",
  );
  yield* step(fs.makeDirectory(directory, { recursive: true }));
  // The time and a random suffix keep dump names unique.
  const suffix = (yield* Random.nextIntBetween(0, 0xff_ff_ff_ff))
    .toString(16)
    .padStart(8, "0");
  const filePath = path.join(
    directory,
    `threads-${yield* Clock.currentTimeMillis}-${suffix}.txt`,
  );
  // The process can exit while the search and the directory setup run.
  if (state.child !== child || !isRunning(child)) {
    return yield* IntegratedServerError.make({
      message: "The Java process exited before the thread dump could start.",
    });
  }
  return yield* Effect.gen(function* () {
    // jcmd parses the diagnostic command itself, so quote the filename too.
    const quotedPath = yield* encodeJsonString(
      process.platform === "win32" ? filePath.split("\\").join("/") : filePath,
    ).pipe(Effect.mapError((cause) => MainProcessCallError.make({ cause })));
    const result = yield* execFile(
      jcmdPath,
      [String(pid), "Thread.dump_to_file", "-format=plain", quotedPath],
      {
        timeoutMs: 15_000,
        killSignal: "SIGKILL",
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      },
    );
    const file = yield* fs
      .stat(filePath)
      .pipe(Effect.orElseSucceed(() => null));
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
        : originalError(error);
      const message = cause instanceof Error ? cause.message : String(cause);
      return IntegratedServerError.make({
        message: `Could not capture the thread dump. Java may not be responding to diagnostic commands. ${message}`,
      });
    }),
  );
});
