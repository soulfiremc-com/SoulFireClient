import { type ChildProcess, execFile } from "node:child_process";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { Clock, Deferred, Effect, Option, Schema } from "effect";
import {
  attemptMainProcessCall as attempt,
  IntegratedServerError,
  MainProcessCallError,
} from "./integrated-server-process";

// oxlint-disable-next-line typescript/strict-void-return -- promisify reads the result from the execFile callback, not from the returned ChildProcess
const executeFile = promisify(execFile);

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

const removeRecord = (pidFilePath: string) =>
  attempt(() => rm(pidFilePath, { force: true }));

const readRecord = (pidFilePath: string): Effect.Effect<PidRecord | null> =>
  attempt(() => readFile(pidFilePath, "utf8")).pipe(
    Effect.map((contents) => Option.getOrNull(decodeRecord(contents))),
    Effect.orElseSucceed(() => null),
  );

/** Records the Java process so a later launch can find it after a crash. */
export const writeIntegratedServerPid = Effect.fn("writeIntegratedServerPid")(
  function* (pidFilePath: string, record: PidRecord) {
    const temporary = `${pidFilePath}.tmp`;
    const contents = yield* encodeRecord(record).pipe(
      Effect.mapError((cause) => MainProcessCallError.make({ cause })),
    );
    yield* attempt(() => writeFile(temporary, contents, "utf8"));
    yield* attempt(() => rename(temporary, pidFilePath));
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
export const recordIntegratedServerPid = (
  child: ChildProcess,
  pidFilePath: string,
  jarPath: string,
  startedAt: number,
  report: (message: string) => void,
) => {
  const { pid } = child;
  if (pid === undefined) return Effect.void;
  return Effect.gen(function* () {
    // Listen before the write starts, so an early exit still clears the record.
    const closed = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const deferred = Deferred.makeUnsafe<undefined>();
        const onClose = () => {
          Deferred.doneUnsafe(deferred, Effect.undefined);
        };
        child.once("close", onClose);
        return { deferred, onClose };
      }),
      ({ onClose }) =>
        Effect.sync(() => child.removeListener("close", onClose)),
    );
    yield* writeIntegratedServerPid(pidFilePath, {
      pid,
      jarPath,
      startedAt,
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          report(
            `Could not record the Java process ID: ${String(error.cause)}`,
          );
        }),
      ),
    );
    yield* Deferred.await(closed.deferred);
    yield* Effect.ignore(clearIntegratedServerPid(pidFilePath, pid));
  }).pipe(Effect.scoped);
};

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

const commandLine = (pid: number): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    if (process.platform === "linux")
      return (yield* attempt(() =>
        readFile(`/proc/${pid}/cmdline`, "utf8"),
      )).replaceAll("\0", " ");
    const { stdout } = yield* attempt(() =>
      process.platform === "win32"
        ? executeFile(
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
            ],
            { timeout: 10_000, windowsHide: true },
          )
        : executeFile("ps", ["-ww", "-p", String(pid), "-o", "command="], {
            timeout: 10_000,
          }),
    );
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
