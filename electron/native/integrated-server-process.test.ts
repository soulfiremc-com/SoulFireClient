import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Exit, Fiber, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { stringifyJson } from "@/lib/json.ts";
import { untilAborted } from "@/tests/deferred";
import { effectTest, rejectionOf } from "@/tests/effect-test";
import {
  appendIntegratedLog,
  createIntegratedServerState,
  type IntegratedProcess,
  IntegratedServerPreparationError,
  killIntegratedServer,
  killIntegratedServerEffect,
  mainProcessLayer,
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
  return Stream.make(new TextEncoder().encode(text)).pipe(
    Stream.run(child.handle.stdin),
  );
}

// Starts at once, like a call of the Promise API that the desktop bridge makes.
const start = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.forkChild(effect, { startImmediately: true });

// The Effect tests reject other startups through the Promise API that IPC calls use.
const startOther = (state: ReturnType<typeof createIntegratedServerState>) =>
  rejectionOf(() =>
    runMainProcessEffect(
      startIntegratedOperation(state, () => Effect.succeed("")),
    ),
  );

effectTest(
  "cancellation waits for preparation cleanup and prevents an overlapping retry",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const cleanupDone = yield* Deferred.make<undefined>();
      const stepStarted = yield* Deferred.make<undefined>();
      const operation = yield* start(
        startIntegratedOperation(state, (signal) =>
          // Like a file write, this step finishes before cancellation applies.
          Effect.uninterruptible(
            Effect.gen(function* () {
              yield* Deferred.succeed(stepStarted, undefined);
              yield* Effect.promise(() => untilAborted(signal));
              yield* Deferred.await(cleanupDone);
              return "";
            }),
          ),
        ),
      );
      yield* Deferred.await(stepStarted);
      const cancelling = yield* start(killIntegratedServerEffect(state));
      assert.equal(state.controller?.signal.aborted, true);
      yield* startOther(state);
      assert.notEqual(state.startup, null);
      yield* Deferred.succeed(cleanupDone, undefined);
      yield* Fiber.join(cancelling);
      const result = yield* Fiber.join(operation);
      assert.equal(result, null);
      assert.equal(state.startup, null);
      assert.equal(state.diagnostics.status, "stopped");
    }),
  { layer: mainProcessLayer },
);

effectTest(
  "cancelling a process stuck before readiness releases startup and reaps the child",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const started = yield* Deferred.make<IntegratedProcess>();
      const operation = yield* start(
        startIntegratedOperation(state, () =>
          waitForIntegratedServerReady(
            state,
            nodeProcess("setInterval(() => {}, 1000)"),
            (child) => Deferred.succeed(started, child),
          ).pipe(Effect.as("")),
        ),
      );
      const child = yield* Deferred.await(started);
      yield* killIntegratedServerEffect(state);
      const result = yield* Fiber.join(operation);
      assert.equal(result, null);
      assert.equal(state.child, null);
      assert.equal(child.running, false);
      assert.equal(state.diagnostics.exitSignal, "SIGTERM");
      assert.equal(state.diagnostics.error, null);
    }),
  { layer: mainProcessLayer, timeout: 10_000 },
);

effectTest(
  "early exit records the exit code and trailing stderr",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const failure = yield* rejectionOf(() =>
        runMainProcessEffect(
          startIntegratedOperation(state, () =>
            waitForIntegratedServerReady(
              state,
              nodeProcess("console.error('failure'); process.exitCode = 7"),
            ).pipe(Effect.as("")),
          ),
        ),
      );
      assert.ok(failure instanceof Error);
      assert.equal(
        failure.message,
        "Java exited with code 7 before SoulFire finished loading.",
      );
      assert.equal(state.diagnostics.exitCode, 7);
      assert.equal(state.diagnostics.status, "failed");
      assert.ok(state.diagnostics.logs.some((log) => log.source === "stderr"));
      assert.equal(state.child, null);
    }),
  { layer: mainProcessLayer, timeout: 10_000 },
);

effectTest(
  "logs and exit status remain available after a ready process crashes",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const result = yield* startIntegratedOperation(state, () =>
        waitForIntegratedServerReady(
          state,
          nodeProcess(
            "console.log('Finished loading!'); process.stdin.once('data', () => { console.error('crash'); process.exitCode = 9; process.stdin.destroy(); });",
          ),
        ).pipe(Effect.as("credentials")),
      );
      assert.notEqual(result, null);
      assert.equal(state.diagnostics.status, "running");
      const child = state.child;
      assert.ok(child);
      yield* writeInput(child, "exit");
      yield* Deferred.await(child.closed);
      assert.equal(state.child, null);
      assert.equal(state.diagnostics.exitCode, 9);
      assert.equal(state.diagnostics.status, "failed");
      assert.ok(state.diagnostics.logs.some((log) => log.source === "stderr"));
    }),
  { layer: mainProcessLayer, timeout: 10_000 },
);

// Windows has no stop signal that a process can ignore.
(process.platform === "win32" ? effectTest.skip : effectTest)(
  "shutdown escalates when Java ignores the initial stop signal",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      yield* waitForIntegratedServerReady(
        state,
        nodeProcess(
          "process.on('SIGTERM', () => {}); console.log('Finished loading!'); setInterval(() => {}, 1000);",
        ),
      );
      state.diagnostics.status = "stopping";
      yield* terminateIntegratedProcess(state, 50);
      assert.equal(state.diagnostics.exitSignal, "SIGKILL");
      assert.equal(state.child, null);
    }),
  { layer: mainProcessLayer, timeout: 10_000 },
);

effectTest(
  "Windows shutdown asks the server console to stop before forcing it",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      yield* waitForIntegratedServerReady(
        state,
        nodeProcess(
          "process.on('SIGTERM', () => {}); console.log('Finished loading!'); process.stdin.on('data', (data) => { if (String(data).trim() === 'stop') process.exit(0); });",
        ),
      );
      state.diagnostics.status = "stopping";
      yield* terminateIntegratedProcess(state, 5000, "win32");
      assert.equal(state.diagnostics.exitCode, 0);
      assert.equal(state.diagnostics.exitSignal, null);
      assert.equal(state.child, null);
    }),
  { layer: mainProcessLayer, timeout: 10_000 },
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
    stringifyJson({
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

effectTest(
  "cancelling Effect preparation awaits scoped finalizers before allowing another startup",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const cleanupDone = yield* Deferred.make<undefined>();
      let releasing = false;
      const operation = yield* start(
        startIntegratedOperation(state, () =>
          Effect.gen(function* () {
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                releasing = true;
              }).pipe(Effect.andThen(Deferred.await(cleanupDone))),
            );
            return yield* Effect.never;
          }),
        ),
      );
      // Let the startup fiber register its finalizer before cancelling it.
      yield* Effect.yieldNow;
      const stopping = yield* start(killIntegratedServerEffect(state));
      const failure = yield* startOther(state);
      assert.ok(failure instanceof Error);
      assert.equal(
        failure.message,
        "The integrated server is already starting, running, or stopping",
      );
      assert.equal(releasing, true);
      assert.notEqual(state.startup, null);
      yield* Deferred.succeed(cleanupDone, undefined);
      yield* Fiber.join(stopping);
      const result = yield* Fiber.join(operation);
      assert.equal(result, null);
      assert.equal(state.startup, null);
      assert.equal(state.diagnostics.status, "stopped");
    }),
  { layer: mainProcessLayer },
);

effectTest(
  "failed Effect preparation releases its scope and preserves the original error",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const error = new Error("JVM extraction failed");
      let released = false;
      const failure = yield* rejectionOf(() =>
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
      );
      assert.equal(failure, error);
      assert.equal(released, true);
      assert.equal(state.diagnostics.status, "failed");
      assert.equal(state.diagnostics.error, error.message);
      assert.equal(state.startup, null);
    }),
);

effectTest(
  "a failed preparation step reports and rethrows its original error",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const error = new Error("JVM download failed");
      const failure = yield* rejectionOf(() =>
        runMainProcessEffect(
          startIntegratedOperation(state, () =>
            Effect.fail(
              IntegratedServerPreparationError.make({ cause: error }),
            ),
          ),
        ),
      );
      assert.equal(failure, error);
      assert.equal(state.diagnostics.status, "failed");
      assert.equal(state.diagnostics.error, error.message);
    }),
);

effectTest(
  "a process that survives a forced stop ends in a failed state instead of stopping forever",
  () =>
    Effect.gen(function* () {
      const state = createIntegratedServerState();
      const signals: string[] = [];
      // A fake child that never exits, like a process stuck in the kernel.
      state.child = {
        pid: 1,
        running: true,
        closed: yield* Deferred.make<undefined>(),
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

      const terminating = yield* start(
        terminateIntegratedProcess(state, 10).pipe(Effect.exit),
      );
      const failure = yield* rejectionOf(() => killIntegratedServer(state));
      assert.ok(failure instanceof Error);
      assert.match(failure.message, /forced stop/u);
      const terminated = yield* Fiber.join(terminating);
      assert.ok(Exit.isFailure(terminated));

      assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
      assert.equal(state.diagnostics.status, "failed");
      assert.match(state.diagnostics.error ?? "", /forced stop/u);
    }),
  { timeout: 15_000 },
);
