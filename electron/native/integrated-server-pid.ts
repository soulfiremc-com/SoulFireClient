import {
  Clock,
  Deferred,
  Effect,
  FileSystem,
  Option,
  Result,
  Schema,
} from "effect";
import { execFile } from "./exec-file";
import {
  type IntegratedProcess,
  IntegratedServerError,
  MainProcessCallError,
  originalError,
} from "./integrated-server-process";

const PidRecordSchema = Schema.Struct({
  pid: Schema.Int,
  jarPath: Schema.String,
  startedAt: Schema.Finite,
});
type PidRecord = typeof PidRecordSchema.Type;

const decodeRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(PidRecordSchema),
);
const encodeRecord = Schema.encodeEffect(
  Schema.fromJsonString(PidRecordSchema),
);

const attempt = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.mapError(effect, (cause) => MainProcessCallError.make({ cause }));

const removeRecord = (pidFilePath: string) =>
  FileSystem.FileSystem.use((fs) =>
    attempt(fs.remove(pidFilePath, { force: true })),
  );

const readRecord = (
  pidFilePath: string,
): Effect.Effect<PidRecord | null, never, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(pidFilePath)).pipe(
    Effect.map((contents) => Option.getOrNull(decodeRecord(contents))),
    Effect.orElseSucceed(() => null),
  );

/** Records the Java process so a later launch can find it after a crash. */
export const writeIntegratedServerPid = Effect.fn("writeIntegratedServerPid")(
  function* (pidFilePath: string, record: PidRecord) {
    const fs = yield* FileSystem.FileSystem;
    const temporary = `${pidFilePath}.tmp`;
    const contents = yield* attempt(encodeRecord(record));
    yield* attempt(fs.writeFileString(temporary, contents));
    yield* attempt(fs.rename(temporary, pidFilePath));
  },
);

/** Removes the record when it still belongs to the given process. */
export const clearIntegratedServerPid = Effect.fn("clearIntegratedServerPid")(
  function* (pidFilePath: string, pid: number) {
    if ((yield* readRecord(pidFilePath))?.pid === pid)
      yield* removeRecord(pidFilePath);
  },
);

/**
 * Records the Java process while it runs and clears the record after it
 * closes. A failed write is reported and does not stop the server.
 */
export const recordIntegratedServerPid = Effect.fn("recordIntegratedServerPid")(
  function* (
    child: IntegratedProcess,
    pidFilePath: string,
    jarPath: string,
    startedAt: number,
    report: (message: string) => void,
  ) {
    const { pid } = child;
    yield* writeIntegratedServerPid(pidFilePath, {
      pid,
      jarPath,
      startedAt,
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          report(
            `Could not record the Java process ID: ${String(originalError(error))}`,
          );
        }),
      ),
    );
    // The closed signal stays set, so an early exit still clears the record.
    yield* Deferred.await(child.closed);
    yield* clearIntegratedServerPid(pidFilePath, pid).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not clear the server PID", error),
      ),
    );
  },
);

function isAlive(pid: number): boolean {
  const probe = Result.try(() => process.kill(pid, 0));
  if (Result.isSuccess(probe)) return true;
  // EPERM means the process exists but belongs to another user.
  const error = probe.failure;
  return error instanceof Error && "code" in error && error.code === "EPERM";
}

const commandLine = (pid: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (process.platform === "linux")
      return (yield* fs.readFileString(`/proc/${pid}/cmdline`)).replaceAll(
        "\0",
        " ",
      );
    const { stdout } = yield* process.platform === "win32"
      ? execFile(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
          ],
          { timeoutMs: 10_000, windowsHide: true },
        )
      : execFile("ps", ["-ww", "-p", String(pid), "-o", "command="], {
          timeoutMs: 10_000,
        });
    return stdout;
  }).pipe(Effect.orElseSucceed(() => null));

/** Polls until the process exits. Gives false when `timeoutMs` passes first. */
const waitForExit = Effect.fn("waitForExit")(function* (
  pid: number,
  timeoutMs: number,
) {
  const deadline = (yield* Clock.currentTimeMillis) + timeoutMs;
  while (isAlive(pid)) {
    if ((yield* Clock.currentTimeMillis) >= deadline) return false;
    yield* Effect.sleep(100);
  }
  return true;
});

/** Stops the process gracefully, then by force. */
const stopProcess = Effect.fn("stopProcess")(function* (
  pid: number,
  gracePeriodMs: number,
) {
  // Windows has no SIGTERM, so this stops the process at once there.
  process.kill(pid, "SIGTERM");
  if (yield* waitForExit(pid, gracePeriodMs)) return undefined;
  process.kill(pid, "SIGKILL");
  if (yield* waitForExit(pid, 5000)) return undefined;
  return yield* IntegratedServerError.make({
    message: `A SoulFire server from an earlier session (PID ${pid}) is still running. Stop it in your system monitor, then try again.`,
  });
});

/**
 * Stops a Java process that an earlier launch left running, for example after
 * Electron crashed or was killed. Otherwise a second server would start on the
 * same data directory. The process is only stopped when its command line still
 * names the recorded jar, so a reused PID never stops an unrelated process.
 */
export const stopStaleIntegratedServer = Effect.fn("stopStaleIntegratedServer")(
  function* (
    pidFilePath: string,
    report: (message: string) => void,
    gracePeriodMs?: number,
  ) {
    const record = yield* readRecord(pidFilePath);
    const running =
      record !== null && isAlive(record.pid)
        ? yield* commandLine(record.pid)
        : null;
    if (
      record !== null &&
      running !== null &&
      (process.platform === "win32"
        ? running.toLowerCase().includes(record.jarPath.toLowerCase())
        : running.includes(record.jarPath))
    ) {
      report(
        `Stopping a SoulFire server that an earlier session left running (PID ${record.pid}).`,
      );
      yield* stopProcess(record.pid, gracePeriodMs ?? 10_000);
    }
    yield* removeRecord(pidFilePath);
  },
);
