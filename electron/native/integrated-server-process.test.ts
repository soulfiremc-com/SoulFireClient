import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { test } from "node:test";
import { Effect } from "effect";
import {
  appendIntegratedLog,
  createIntegratedServerState,
  IntegratedServerPreparationError,
  killIntegratedServer,
  runIntegratedServerEffect,
  startIntegratedOperation,
  terminateIntegratedProcess,
  waitForIntegratedServerReady,
} from "./integrated-server-process";

test("cancellation waits for preparation cleanup and prevents an overlapping retry", async () => {
  const state = createIntegratedServerState();
  const cleanup = new EventEmitter();
  const cleanupDone = once(cleanup, "done");
  const stepStarted = once(cleanup, "started");
  const operation = runIntegratedServerEffect(
    startIntegratedOperation(state, (signal) =>
      // Like a file write, this step finishes before cancellation applies.
      Effect.uninterruptible(
        Effect.promise(async () => {
          const aborted = once(signal, "abort");
          cleanup.emit("started");
          await aborted;
          await cleanupDone;
          return "";
        }),
      ),
    ),
  );
  await stepStarted;
  const cancelling = killIntegratedServer(state);
  assert.equal(state.controller?.signal.aborted, true);
  await assert.rejects(
    runIntegratedServerEffect(
      startIntegratedOperation(state, () => Effect.succeed("")),
    ),
  );
  assert.notEqual(state.startup, null);
  cleanup.emit("done");
  await cancelling;
  assert.equal(await operation, null);
  assert.equal(state.startup, null);
  assert.equal(state.diagnostics.status, "stopped");
});

test(
  "cancelling a process stuck before readiness releases startup and reaps the child",
  {
    timeout: 10_000,
  },
  async () => {
    const state = createIntegratedServerState();
    const spawned = new EventEmitter();
    const started = once(spawned, "child");
    const children: ChildProcessWithoutNullStreams[] = [];
    const operation = runIntegratedServerEffect(
      startIntegratedOperation(state, () =>
        waitForIntegratedServerReady(state, () => {
          const child = spawn(
            process.execPath,
            ["-e", "setInterval(() => {}, 1000)"],
            { stdio: "pipe" },
          );
          children.push(child);
          spawned.emit("child");
          return child;
        }).pipe(Effect.as("")),
      ),
    );
    await started;
    const [child] = children;
    assert.ok(child);
    await killIntegratedServer(state);
    assert.equal(await operation, null);
    assert.equal(state.child, null);
    assert.notEqual(child.exitCode ?? child.signalCode, null);
    assert.equal(state.diagnostics.error, null);
  },
);

test(
  "early exit records the exit code and trailing stderr",
  {
    timeout: 10_000,
  },
  async () => {
    const state = createIntegratedServerState();
    await assert.rejects(
      runIntegratedServerEffect(
        startIntegratedOperation(state, () =>
          waitForIntegratedServerReady(state, () =>
            spawn(
              process.execPath,
              ["-e", "console.error('failure'); process.exitCode = 7"],
              { stdio: "pipe" },
            ),
          ).pipe(Effect.as("")),
        ),
      ),
      { message: "Java exited with code 7 before SoulFire finished loading." },
    );
    assert.equal(state.diagnostics.exitCode, 7);
    assert.equal(state.diagnostics.status, "failed");
    assert.ok(state.diagnostics.logs.some((log) => log.source === "stderr"));
    assert.equal(state.child, null);
  },
);

test(
  "logs and exit status remain available after a ready process crashes",
  {
    timeout: 10_000,
  },
  async () => {
    const state = createIntegratedServerState();
    const child = spawn(
      process.execPath,
      [
        "-e",
        "console.log('Finished loading!'); process.stdin.once('data', () => { console.error('crash'); process.exitCode = 9; process.stdin.destroy(); });",
      ],
      { stdio: "pipe" },
    );
    const result = await runIntegratedServerEffect(
      startIntegratedOperation(state, () =>
        waitForIntegratedServerReady(state, () => child).pipe(
          Effect.as("credentials"),
        ),
      ),
    );
    assert.notEqual(result, null);
    assert.equal(state.diagnostics.status, "running");
    const closed = once(child, "close");
    child.stdin.end("exit");
    await closed;
    assert.equal(state.diagnostics.exitCode, 9);
    assert.equal(state.diagnostics.status, "failed");
    assert.ok(state.diagnostics.logs.some((log) => log.source === "stderr"));
  },
);

test(
  "shutdown escalates when Java ignores the initial stop signal",
  {
    timeout: 10_000,
    skip: process.platform === "win32",
  },
  async () => {
    const state = createIntegratedServerState();
    const child = spawn(
      process.execPath,
      [
        "-e",
        "process.on('SIGTERM', () => {}); console.log('Finished loading!'); setInterval(() => {}, 1000);",
      ],
      { stdio: "pipe" },
    );
    await runIntegratedServerEffect(
      waitForIntegratedServerReady(state, () => child),
    );
    state.diagnostics.status = "stopping";
    await runIntegratedServerEffect(terminateIntegratedProcess(state, 50));
    assert.equal(child.signalCode, "SIGKILL");
    assert.equal(state.child, null);
  },
);

test(
  "Windows shutdown asks the server console to stop before forcing it",
  { timeout: 10_000 },
  async () => {
    const state = createIntegratedServerState();
    const child = spawn(
      process.execPath,
      [
        "-e",
        "process.on('SIGTERM', () => {}); console.log('Finished loading!'); process.stdin.on('data', (data) => { if (String(data).trim() === 'stop') process.exit(0); });",
      ],
      { stdio: "pipe" },
    );
    await runIntegratedServerEffect(
      waitForIntegratedServerReady(state, () => child),
    );
    state.diagnostics.status = "stopping";
    await runIntegratedServerEffect(
      terminateIntegratedProcess(state, 5000, "win32"),
    );
    assert.equal(child.exitCode, 0);
    assert.equal(child.signalCode, null);
    assert.equal(state.child, null);
  },
);

test("diagnostic output stays bounded while retaining stable log identities", () => {
  const state = createIntegratedServerState();
  for (let count = 0; count < 3000; count++)
    appendIntegratedLog(state, "x".repeat(1000));
  assert.ok(state.logCharacters <= 1_000_000);
  assert.ok(state.diagnostics.logs.length <= 2000);
  assert.ok(state.diagnostics.droppedLogCount > 0);
  assert.equal(
    new Set(state.diagnostics.logs.map((log) => log.id)).size,
    state.diagnostics.logs.length,
  );
});

test("process diagnostics strip interaction controls and retain token redaction", () => {
  const state = createIntegratedServerState();
  const payload = Buffer.from(
    JSON.stringify({
      click: { action: "copy_to_clipboard", value: "hidden-token" },
    }),
  ).toString("base64url");
  const message = appendIntegratedLog(
    state,
    `\u001B]777;soulfire;1;${payload}\u001B\\Copy token\u001B]777;soulfire;1;-\u001B\\ \u001B[31mtext\u001B[0m Bearer visible-token`,
    "stdout",
  );
  assert.equal(message, "Copy token text Bearer [redacted]");
  assert.equal(state.diagnostics.logs[0]?.message, message);
  assert.equal(state.diagnostics.logs[0].source, "stdout");
});

test("cancelling Effect preparation awaits scoped finalizers before allowing another startup", async () => {
  const state = createIntegratedServerState();
  const cleanup = new EventEmitter();
  const cleanupDone = once(cleanup, "done");
  let releasing = false;
  const operation = runIntegratedServerEffect(
    startIntegratedOperation(state, () =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            releasing = true;
            await cleanupDone;
          }),
        );
        return yield* Effect.never;
      }),
    ),
  );
  // Let the startup fiber register its finalizer before cancelling it.
  await Effect.runPromise(Effect.yieldNow);
  const stopping = killIntegratedServer(state);
  await assert.rejects(
    runIntegratedServerEffect(
      startIntegratedOperation(state, () => Effect.succeed("")),
    ),
    {
      message:
        "The integrated server is already starting, running, or stopping",
    },
  );
  assert.equal(releasing, true);
  assert.notEqual(state.startup, null);
  cleanup.emit("done");
  await stopping;
  assert.equal(await operation, null);
  assert.equal(state.startup, null);
  assert.equal(state.diagnostics.status, "stopped");
});

test("failed Effect preparation releases its scope and preserves the original error", async () => {
  const state = createIntegratedServerState();
  const error = new Error("JVM extraction failed");
  let released = false;
  await assert.rejects(
    runIntegratedServerEffect(
      startIntegratedOperation(state, () =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              released = true;
            }),
          );
          return yield* Effect.fail(error);
        }),
      ),
    ),
    (cause) => cause === error,
  );
  assert.equal(released, true);
  assert.equal(state.diagnostics.status, "failed");
  assert.equal(state.diagnostics.error, error.message);
  assert.equal(state.startup, null);
});

test("a failed preparation step reports and rethrows its original error", async () => {
  const state = createIntegratedServerState();
  const error = new Error("JVM download failed");
  await assert.rejects(
    runIntegratedServerEffect(
      startIntegratedOperation(state, () =>
        Effect.fail(IntegratedServerPreparationError.make({ cause: error })),
      ),
    ),
    (cause) => cause === error,
  );
  assert.equal(state.diagnostics.status, "failed");
  assert.equal(state.diagnostics.error, error.message);
});

test(
  "a process that survives a forced stop ends in a failed state instead of stopping forever",
  { timeout: 15_000 },
  async () => {
    const state = createIntegratedServerState();
    const signals: string[] = [];
    // A fake child that never exits, like a process stuck in the kernel.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members terminateIntegratedProcess uses
    state.child = Object.assign(new EventEmitter(), {
      exitCode: null,
      signalCode: null,
      kill: (signal: string) => {
        signals.push(signal);
        return true;
      },
    }) as unknown as NonNullable<typeof state.child>;
    state.diagnostics.status = "running";

    const terminating = runIntegratedServerEffect(
      terminateIntegratedProcess(state, 10),
    );
    await assert.rejects(killIntegratedServer(state), /forced stop/u);
    await assert.rejects(terminating);

    assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
    assert.equal(state.diagnostics.status, "failed");
    assert.match(state.diagnostics.error ?? "", /forced stop/u);
  },
);
