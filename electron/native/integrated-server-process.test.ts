import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { test } from "node:test";
import { Deferred, Effect, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  appendIntegratedLog,
  createIntegratedServerState,
  type IntegratedProcess,
  IntegratedServerPreparationError,
  killIntegratedServer,
  runMainProcessEffect,
  startIntegratedOperation,
  terminateIntegratedProcess,
  waitForIntegratedServerReady,
} from "./integrated-server-process";

/** Runs a Node script with the stdio setup the integrated server uses. */
function nodeProcess(script: string) {
  return ChildProcess.make(process.execPath, ["-e", script], {
    detached: false,
    stdin: { stream: "pipe", endOnDone: false },
  });
}

function writeInput(child: IntegratedProcess, text: string) {
  return runMainProcessEffect(
    Stream.make(new TextEncoder().encode(text)).pipe(
      Stream.run(child.handle.stdin),
    ),
  );
}

test("cancellation waits for preparation cleanup and prevents an overlapping retry", async () => {
  const state = createIntegratedServerState();
  const cleanup = new EventEmitter();
  const cleanupDone = once(cleanup, "done");
  const stepStarted = once(cleanup, "started");
  const operation = runMainProcessEffect(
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
    runMainProcessEffect(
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
    const children: IntegratedProcess[] = [];
    const operation = runMainProcessEffect(
      startIntegratedOperation(state, () =>
        waitForIntegratedServerReady(
          state,
          nodeProcess("setInterval(() => {}, 1000)"),
          (child) =>
            Effect.sync(() => {
              children.push(child);
              spawned.emit("child");
            }),
        ).pipe(Effect.as("")),
      ),
    );
    await started;
    const [child] = children;
    assert.ok(child);
    await killIntegratedServer(state);
    assert.equal(await operation, null);
    assert.equal(state.child, null);
    assert.equal(child.running, false);
    assert.equal(state.diagnostics.exitSignal, "SIGTERM");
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
      runMainProcessEffect(
        startIntegratedOperation(state, () =>
          waitForIntegratedServerReady(
            state,
            nodeProcess("console.error('failure'); process.exitCode = 7"),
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
    const result = await runMainProcessEffect(
      startIntegratedOperation(state, () =>
        waitForIntegratedServerReady(
          state,
          nodeProcess(
            "console.log('Finished loading!'); process.stdin.once('data', () => { console.error('crash'); process.exitCode = 9; process.stdin.destroy(); });",
          ),
        ).pipe(Effect.as("credentials")),
      ),
    );
    assert.notEqual(result, null);
    assert.equal(state.diagnostics.status, "running");
    const child = state.child;
    assert.ok(child);
    await writeInput(child, "exit");
    await runMainProcessEffect(child.closed.pipe(Deferred.await));
    assert.equal(state.child, null);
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
    await runMainProcessEffect(
      waitForIntegratedServerReady(
        state,
        nodeProcess(
          "process.on('SIGTERM', () => {}); console.log('Finished loading!'); setInterval(() => {}, 1000);",
        ),
      ),
    );
    state.diagnostics.status = "stopping";
    await runMainProcessEffect(terminateIntegratedProcess(state, 50));
    assert.equal(state.diagnostics.exitSignal, "SIGKILL");
    assert.equal(state.child, null);
  },
);

test(
  "Windows shutdown asks the server console to stop before forcing it",
  { timeout: 10_000 },
  async () => {
    const state = createIntegratedServerState();
    await runMainProcessEffect(
      waitForIntegratedServerReady(
        state,
        nodeProcess(
          "process.on('SIGTERM', () => {}); console.log('Finished loading!'); process.stdin.on('data', (data) => { if (String(data).trim() === 'stop') process.exit(0); });",
        ),
      ),
    );
    state.diagnostics.status = "stopping";
    await runMainProcessEffect(
      terminateIntegratedProcess(state, 5000, "win32"),
    );
    assert.equal(state.diagnostics.exitCode, 0);
    assert.equal(state.diagnostics.exitSignal, null);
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
  const operation = runMainProcessEffect(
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
  await runMainProcessEffect(Effect.yieldNow);
  const stopping = killIntegratedServer(state);
  await assert.rejects(
    runMainProcessEffect(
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
    runMainProcessEffect(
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
    runMainProcessEffect(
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
    state.child = {
      pid: 1,
      running: true,
      closed: Deferred.makeUnsafe<undefined>(),
      handle: ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.never,
        exitStatus: Effect.never,
        isRunning: Effect.succeed(true),
        kill: (options) =>
          Effect.sync(() => {
            signals.push(options?.killSignal ?? "SIGTERM");
          }),
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      }),
    };
    state.diagnostics.status = "running";

    const terminating = runMainProcessEffect(
      terminateIntegratedProcess(state, 10),
    );
    await assert.rejects(killIntegratedServer(state), /forced stop/u);
    await assert.rejects(terminating);

    assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
    assert.equal(state.diagnostics.status, "failed");
    assert.match(state.diagnostics.error ?? "", /forced stop/u);
  },
);
