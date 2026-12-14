import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  clearIntegratedServerPid,
  recordIntegratedServerPid,
  stopStaleIntegratedServer,
  writeIntegratedServerPid,
} from "./integrated-server-pid";
import { Deferred, Effect, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";
import {
  type IntegratedProcess,
  runMainProcessEffect,
} from "./integrated-server-process";

async function setup(context: { after: (fn: () => unknown) => void }) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "soulfire-pid-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const jarPath = path.join(directory, "SoulFireDedicated-test.jar");
  // The script ignores its arguments, so the jar path only marks the process.
  const child = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)", jarPath],
    { stdio: "ignore" },
  );
  context.after(() => child.kill("SIGKILL"));
  assert.ok(child.pid);
  return {
    child,
    pid: child.pid,
    jarPath,
    pidFilePath: path.join(directory, "integrated-server.pid"),
  };
}

const fileExists = (filePath: string) =>
  stat(filePath)
    .then(() => true)
    .catch(() => false);

test(
  "a server left running by an earlier session is stopped before the next start",
  { timeout: 15_000, skip: process.platform === "win32" },
  async (context) => {
    const { child, pid, jarPath, pidFilePath } = await setup(context);
    await runMainProcessEffect(
      writeIntegratedServerPid(pidFilePath, {
        pid,
        jarPath,
        startedAt: 0,
      }),
    );
    const exited = once(child, "exit");
    const reports: string[] = [];

    await runMainProcessEffect(
      stopStaleIntegratedServer(pidFilePath, (message) => {
        reports.push(message);
      }),
    );

    await exited;
    assert.equal(child.signalCode, "SIGTERM");
    assert.equal(reports.length, 1);
    assert.equal(await fileExists(pidFilePath), false);
  },
);

test(
  "a reused process ID is not stopped when the command line names another jar",
  { timeout: 15_000, skip: process.platform === "win32" },
  async (context) => {
    const { child, pid, pidFilePath } = await setup(context);
    await runMainProcessEffect(
      writeIntegratedServerPid(pidFilePath, {
        pid,
        jarPath: "/elsewhere/other.jar",
        startedAt: 0,
      }),
    );

    await runMainProcessEffect(
      stopStaleIntegratedServer(pidFilePath, () => {
        assert.fail("Nothing should be reported");
      }),
    );

    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null);
    assert.equal(await fileExists(pidFilePath), false);
  },
);

test("an unreadable record is discarded and only the owner clears a record", async (context) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "soulfire-pid-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const pidFilePath = path.join(directory, "integrated-server.pid");
  await writeFile(pidFilePath, "not json");
  await runMainProcessEffect(stopStaleIntegratedServer(pidFilePath, () => {}));
  assert.equal(await fileExists(pidFilePath), false);

  await runMainProcessEffect(
    writeIntegratedServerPid(pidFilePath, {
      pid: 123,
      jarPath: "a.jar",
      startedAt: 0,
    }),
  );
  await runMainProcessEffect(clearIntegratedServerPid(pidFilePath, 456));
  assert.equal(await fileExists(pidFilePath), true);
  await runMainProcessEffect(clearIntegratedServerPid(pidFilePath, 123));
  assert.equal(await fileExists(pidFilePath), false);
});

test(
  "the process record exists while Java runs and is cleared after it closes",
  { timeout: 15_000 },
  async (context) => {
    const { child, pid, jarPath, pidFilePath } = await setup(context);
    const closed = Deferred.makeUnsafe<undefined>();
    child.once("close", () => {
      Deferred.doneUnsafe(closed, Effect.undefined);
    });
    // The record uses only the process ID and the closed signal.
    const integrated: IntegratedProcess = {
      pid,
      running: true,
      closed,
      handle: ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(pid),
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
    const recording = runMainProcessEffect(
      recordIntegratedServerPid(integrated, pidFilePath, jarPath, 0, () => {
        assert.fail("The record should be written");
      }),
    );
    while (!(await fileExists(pidFilePath))) await delay(10);

    child.kill("SIGKILL");
    await recording;
    assert.equal(await fileExists(pidFilePath), false);
  },
);
