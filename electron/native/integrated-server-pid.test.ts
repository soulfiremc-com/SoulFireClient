import assert from "node:assert/strict";
import {
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Path,
  Sink,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { effectTest } from "@/tests/effect-test";
import {
  clearIntegratedServerPid,
  recordIntegratedServerPid,
  stopStaleIntegratedServer,
  writeIntegratedServerPid,
} from "./integrated-server-pid";
import {
  type IntegratedProcess,
  mainProcessLayer,
} from "./integrated-server-process";

// Stopping a stale server reads the command line of a process ID, which these tests only do on Unix.
const unixTest = process.platform === "win32" ? effectTest.skip : effectTest;

const tempDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped({ prefix: "soulfire-pid-" });
});

/** Starts a long-running process that the test scope kills. */
const setup = Effect.gen(function* () {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const directory = yield* tempDirectory;
  const jarPath = path.join(directory, "SoulFireDedicated-test.jar");
  // The script ignores its arguments, so the jar path only marks the process.
  const child = yield* spawner.spawn(
    ChildProcess.make(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)", jarPath],
      {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        killSignal: "SIGKILL",
      },
    ),
  );
  return {
    child,
    pid: child.pid,
    jarPath,
    pidFilePath: path.join(directory, "integrated-server.pid"),
  };
});

const fileExists = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.exists(filePath);
  });

unixTest(
  "a server left running by an earlier session is stopped before the next start",
  () =>
    Effect.gen(function* () {
      const { child, pid, jarPath, pidFilePath } = yield* setup;
      yield* writeIntegratedServerPid(pidFilePath, {
        pid,
        jarPath,
        startedAt: 0,
      });
      const reports: string[] = [];

      yield* stopStaleIntegratedServer(pidFilePath, (message) => {
        reports.push(message);
      });

      const status = yield* child.exitStatus;
      assert.deepEqual(status, { _tag: "Signaled", signal: "SIGTERM" });
      assert.equal(reports.length, 1);
      const recorded = yield* fileExists(pidFilePath);
      assert.equal(recorded, false);
    }),
  { layer: mainProcessLayer, timeout: 15_000 },
);

unixTest(
  "a reused process ID is not stopped when the command line names another jar",
  () =>
    Effect.gen(function* () {
      const { child, pid, pidFilePath } = yield* setup;
      yield* writeIntegratedServerPid(pidFilePath, {
        pid,
        jarPath: "/elsewhere/other.jar",
        startedAt: 0,
      });

      yield* stopStaleIntegratedServer(pidFilePath, () => {
        assert.fail("Nothing should be reported");
      });

      const running = yield* child.isRunning;
      assert.equal(running, true);
      const recorded = yield* fileExists(pidFilePath);
      assert.equal(recorded, false);
    }),
  { layer: mainProcessLayer, timeout: 15_000 },
);

effectTest(
  "an unreadable record is discarded and only the owner clears a record",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* tempDirectory;
      const pidFilePath = path.join(directory, "integrated-server.pid");
      yield* fs.writeFileString(pidFilePath, "not json");
      yield* stopStaleIntegratedServer(pidFilePath, () => {});
      const discarded = yield* fileExists(pidFilePath);
      assert.equal(discarded, false);

      yield* writeIntegratedServerPid(pidFilePath, {
        pid: 123,
        jarPath: "a.jar",
        startedAt: 0,
      });
      yield* clearIntegratedServerPid(pidFilePath, 456);
      const kept = yield* fileExists(pidFilePath);
      assert.equal(kept, true);
      yield* clearIntegratedServerPid(pidFilePath, 123);
      const cleared = yield* fileExists(pidFilePath);
      assert.equal(cleared, false);
    }),
  { layer: mainProcessLayer },
);

effectTest(
  "the process record exists while Java runs and is cleared after it closes",
  () =>
    Effect.gen(function* () {
      const { child, pid, jarPath, pidFilePath } = yield* setup;
      const closed = yield* Deferred.make<undefined>();
      yield* child.exitStatus.pipe(
        Effect.ignore,
        Effect.andThen(Deferred.succeed(closed, undefined)),
        Effect.forkChild,
      );
      // The record uses only the process ID and the closed signal.
      const integrated: IntegratedProcess = {
        pid,
        running: true,
        closed,
        handle: ChildProcessSpawner.makeHandle({
          pid,
          exitCode: Effect.never,
          exitStatus: Effect.never,
          isRunning: Effect.succeed(true),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.empty,
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      };
      const recording = yield* Effect.forkChild(
        recordIntegratedServerPid(integrated, pidFilePath, jarPath, 0, () => {
          assert.fail("The record should be written");
        }),
      );
      let recorded = yield* fileExists(pidFilePath);
      while (!recorded) {
        yield* Effect.sleep("10 millis");
        recorded = yield* fileExists(pidFilePath);
      }

      yield* child.kill({ killSignal: "SIGKILL" });
      yield* Fiber.join(recording);
      const cleared = yield* fileExists(pidFilePath);
      assert.equal(cleared, false);
    }),
  { layer: mainProcessLayer, timeout: 15_000 },
);
