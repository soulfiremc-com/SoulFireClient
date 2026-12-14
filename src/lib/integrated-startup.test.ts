import { expect, mock } from "bun:test";
import { Effect, Exit, Fiber } from "effect";
import type { DesktopIntegratedServerCredentials } from "@/lib/desktop-api";
import { effectTest } from "@/tests/effect-test.ts";
import { createIntegratedStartup } from "./integrated-startup";

const credentials = { address: "http://127.0.0.1:38765", token: "jwt" };

function deferred<T>() {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

function setup() {
  const run = deferred<DesktopIntegratedServerCredentials | null>();
  const kill = mock(() => Promise.resolve());
  const startup = createIntegratedStartup({ kill, run: () => run.promise });
  const onReady = mock(() => Promise.resolve());
  const onError = mock(() => {});
  const start = startup.start({ onReady, onError });
  return { run, kill, startup, start, onReady, onError };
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
      const failedKill = deferred<undefined>();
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
