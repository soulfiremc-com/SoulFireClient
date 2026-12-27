import { expect, mock } from "bun:test";
import { Effect, Exit, Fiber } from "effect";
import type { DesktopIntegratedServerCredentials } from "@/lib/desktop-api";
import type {
  LauncherFailure,
  StartupDiagnostics,
} from "@/lib/launcher-startup";
import { externalCall } from "@/lib/external-call.ts";
import { effectTest } from "@/tests/effect-test.ts";
import { createIntegratedStartup } from "./integrated-startup";
import { deferred } from "@/tests/deferred";

const credentials = { address: "http://127.0.0.1:38765", token: "jwt" };

function setup(readDiagnostics?: () => Promise<StartupDiagnostics>) {
  const run = deferred<DesktopIntegratedServerCredentials | null, Error>();
  const kill = mock(() => Promise.resolve());
  const startup = createIntegratedStartup({
    kill: externalCall(kill),
    ...(readDiagnostics ? { diagnostics: externalCall(readDiagnostics) } : {}),
    run: externalCall(() => run.promise),
  });
  const onReady = mock(() => Promise.resolve());
  const onError = mock<(_failure: LauncherFailure) => void>(() => {});
  const onSignedIn = mock(() => {});
  const start = startup.start({ onReady, onError, onSignedIn });
  return { run, kill, startup, start, onReady, onError, onSignedIn };
}

/** Lets the desktop bridge Promises and the startup fiber settle. */
const flush = Effect.sleep("1 millis");

/** The message of a failed cancel, or null when it stopped the startup. */
const cancelFailure = (fiber: Fiber.Fiber<unknown, { message: string }>) =>
  Fiber.await(fiber).pipe(
    Effect.map((exit) =>
      Exit.isFailure(exit)
        ? exit.cause.reasons.map((reason) =>
            reason._tag === "Fail" ? reason.error.message : reason._tag,
          )[0]
        : null,
    ),
  );

effectTest("a started server signs in with its credentials", () =>
  Effect.gen(function* () {
    const { run, start, onReady, onError } = setup();
    yield* start;
    yield* flush;
    run.resolve(credentials);
    yield* flush;
    expect(onReady).toHaveBeenCalledWith(credentials);
    expect(onError).not.toHaveBeenCalled();
  }),
);

effectTest("a second start while one runs is ignored", () =>
  Effect.gen(function* () {
    const { run, kill, start, onReady } = setup();
    yield* start;
    yield* start;
    run.resolve(credentials);
    yield* flush;
    expect(kill).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
  }),
);

effectTest("a server stopped elsewhere reports a failure", () =>
  Effect.gen(function* () {
    const { run, start, onReady, onError } = setup();
    yield* start;
    run.resolve(null);
    yield* flush;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
  }),
);

effectTest("cancelling drops a late result and allows a new start", () =>
  Effect.gen(function* () {
    const { run, kill, startup, start, onReady, onError } = setup();
    yield* start;
    yield* flush;
    // The Cancel button runs cancel at once, so it marks the attempt before
    // the late result arrives.
    const cancelled = yield* Effect.forkChild(startup.cancel, {
      startImmediately: true,
    });
    run.resolve(credentials);
    yield* Fiber.join(cancelled);
    expect(kill).toHaveBeenCalledTimes(2);
    expect(onReady).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    yield* start;
    yield* flush;
    expect(kill).toHaveBeenCalledTimes(3);
  }),
);

effectTest("a failure after cancelling stays silent", () =>
  Effect.gen(function* () {
    const { run, startup, start, onError } = setup();
    yield* start;
    yield* flush;
    const cancelled = yield* Effect.forkChild(startup.cancel, {
      startImmediately: true,
    });
    run.reject(new Error("process exited"));
    yield* Fiber.join(cancelled);
    expect(onError).not.toHaveBeenCalled();
  }),
);

effectTest(
  "if the process cannot be stopped, the startup keeps reporting",
  () =>
    Effect.gen(function* () {
      const { run, kill, startup, start, onReady } = setup();
      yield* start;
      yield* flush;
      kill.mockRejectedValueOnce(new Error("kill failed"));
      const cancelled = yield* Effect.forkChild(startup.cancel, {
        startImmediately: true,
      });
      const failure = yield* cancelFailure(cancelled);
      expect(failure).toBe("kill failed");
      yield* flush;
      run.resolve(credentials);
      yield* flush;
      expect(onReady).toHaveBeenCalledWith(credentials);
    }),
);

effectTest(
  "if stopping fails after the startup ended, it reports a failure",
  () =>
    Effect.gen(function* () {
      const { run, kill, startup, start, onReady, onError } = setup();
      yield* start;
      yield* flush;
      const failedKill = deferred<undefined, Error>();
      kill.mockReturnValueOnce(failedKill.promise);
      const cancelled = yield* Effect.forkChild(startup.cancel, {
        startImmediately: true,
      });
      // The process exits on its own while the stop request is pending.
      run.reject(new Error("process exited"));
      yield* flush;
      failedKill.reject(new Error("kill failed"));
      const failure = yield* cancelFailure(cancelled);
      expect(failure).toBe("kill failed");
      yield* flush;
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onReady).not.toHaveBeenCalled();
    }),
);

const oldCrash: StartupDiagnostics = {
  status: "failed",
  startedAt: 1,
  processStartedAt: 2,
  operation: "launch",
  exitCode: 1,
  error: "Could not bind to port",
  logs: [],
};

effectTest(
  "a preflight failure keeps its cause even when diagnostics cannot be read",
  () =>
    Effect.gen(function* () {
      const readDiagnostics = mock<
        () => Promise<StartupDiagnostics>
      >().mockRejectedValue(new Error("desktop unavailable"));
      const { run, start, onError, onReady } = setup(readDiagnostics);
      yield* start;
      yield* flush;
      run.reject(new Error("Failed to read launcher settings"));
      yield* flush;
      expect(onReady).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith({
        kind: "storage",
        stage: "prepare",
        operation: "settings",
        retryable: false,
      });
    }),
);

effectTest("an earlier crash cannot replace a failed transfer", () =>
  Effect.gen(function* () {
    const { run, start, onError } = setup(() => Promise.resolve(oldCrash));
    yield* start;
    yield* flush;
    run.reject(
      new Error("Download failed (HTTP 503) for https://example.com/private"),
    );
    yield* flush;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({
      kind: "download",
      stage: "prepare",
      operation: "prepare",
      retryable: true,
      httpStatus: 503,
    });
  }),
);

effectTest("a rejected sign-in cannot also report a successful startup", () =>
  Effect.gen(function* () {
    const { run, start, onError, onReady, onSignedIn } = setup();
    onReady.mockRejectedValueOnce(new Error("storage rejected"));
    yield* start;
    yield* flush;
    run.resolve(credentials);
    yield* flush;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({
      kind: "sign-in",
      stage: "connect",
      operation: "sign-in",
      retryable: true,
    });
    expect(onSignedIn).not.toHaveBeenCalled();
  }),
);

effectTest(
  "cancelling while diagnostics settle discards the failed attempt",
  () =>
    Effect.gen(function* () {
      const response = deferred<StartupDiagnostics>();
      const { run, startup, start, onError, onReady } = setup(
        () => response.promise,
      );
      yield* start;
      yield* flush;
      run.reject(new Error("Java exited with code 1"));
      yield* flush;
      const cancelled = yield* Effect.forkChild(startup.cancel, {
        startImmediately: true,
      });
      yield* flush;
      response.resolve(oldCrash);
      yield* Fiber.join(cancelled);
      expect(onError).not.toHaveBeenCalled();
      expect(onReady).not.toHaveBeenCalled();
    }),
);

effectTest(
  "an unresponsive diagnostics bridge cannot block the next attempt",
  () =>
    Effect.gen(function* () {
      const response = deferred<StartupDiagnostics>();
      const { run, start, onError } = setup(() => response.promise);
      yield* start;
      yield* flush;
      run.reject(new Error("Java exited with code 1"));
      yield* Effect.sleep("1100 millis");
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith({
        operation: "launch",
        stage: "start",
        retryable: true,
        kind: "unknown",
      });
      response.resolve(oldCrash);
      yield* flush;
      expect(onError).toHaveBeenCalledTimes(1);
    }),
);
