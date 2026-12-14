import { TaggedError as TaggedFailure } from "effect/Schema";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import readline from "node:readline";
import { stripVTControlCharacters } from "node:util";
import {
  Cause,
  Clock,
  DateTime,
  Schema,
  Deferred,
  Effect,
  Exit,
  Fiber,
  type Scope,
} from "effect";
import type {
  DesktopIntegratedServerDiagnostics,
  DesktopIntegratedServerLog,
} from "../../src/lib/desktop-api";

export class IntegratedServerError extends TaggedFailure<
  IntegratedServerError,
  { readonly brand: unique symbol }
>()("IntegratedServerError", {
  message: Schema.String,
}) {}

/**
 * Wraps a failed preparation step. Startup reports and rethrows the original
 * cause, so callers see the same error as the step produced.
 */
export class IntegratedServerPreparationError extends TaggedFailure<
  IntegratedServerPreparationError,
  { readonly brand: unique symbol }
>()("IntegratedServerPreparationError", {
  cause: Schema.Unknown,
}) {}

/**
 * A Promise-based Node or Electron call failed. Like a failed preparation
 * step, it rejects with the original error at the runtime boundary.
 */
export class MainProcessCallError extends TaggedFailure<
  MainProcessCallError,
  { readonly brand: unique symbol }
>()("MainProcessCallError", {
  cause: Schema.Unknown,
}) {}

/** Runs a Promise-based call and keeps the error it rejects with. */
export const attemptMainProcessCall = <A>(
  call: () => Promise<A>,
): Effect.Effect<A, MainProcessCallError> =>
  Effect.tryPromise({
    try: call,
    catch: (cause) => MainProcessCallError.make({ cause }),
  });

function startupFailure(cause: Cause.Cause<unknown>): unknown {
  const error = Cause.squash(cause);
  return Schema.is(IntegratedServerPreparationError)(error) ||
    Schema.is(MainProcessCallError)(error)
    ? error.cause
    : error;
}

/**
 * Runs a main process Effect for an Electron IPC handler, protocol handler, or
 * app lifecycle callback. A failure rejects with the squashed error, and a
 * failed integrated server preparation step rejects with its original error,
 * so the renderer and the logs see the same message as before. A failed
 * `MainProcessCallError` rejects with its original error too.
 */
export function runMainProcessEffect<A, E>(
  effect: Effect.Effect<A, E>,
): Promise<A> {
  return Effect.runPromiseExit(effect).then((exit) => {
    if (Exit.isFailure(exit)) throw startupFailure(exit.cause);
    return exit.value;
  });
}

const MAX_LOG_LINES = 2000;
const MAX_LOG_CHARACTERS = 1_000_000;

/** A running startup. Its fiber is set once the startup begins to run. */
interface IntegratedServerStartup {
  fiber: Fiber.Fiber<unknown, unknown> | null;
  readonly done: Deferred.Deferred<undefined>;
}

export interface IntegratedServerState {
  child: ChildProcessWithoutNullStreams | null;
  processFiber: Fiber.Fiber<void> | null;
  controller: AbortController | null;
  startup: IntegratedServerStartup | null;
  termination: Deferred.Deferred<undefined, IntegratedServerError> | null;
  jcmdPath: string | null | undefined;
  jcmdSearch: Fiber.Fiber<void> | null;
  diagnostics: Omit<DesktopIntegratedServerDiagnostics, "jcmdPath">;
  logSequence: number;
  logCharacters: number;
}

export function createIntegratedServerState(): IntegratedServerState {
  return {
    child: null,
    processFiber: null,
    controller: null,
    startup: null,
    termination: null,
    jcmdPath: undefined,
    jcmdSearch: null,
    diagnostics: {
      status: "idle",
      pid: null,
      startedAt: null,
      processStartedAt: null,
      exitedAt: null,
      exitCode: null,
      exitSignal: null,
      error: null,
      javaPath: null,
      jarPath: null,
      dataDirectory: "",
      port: null,
      logs: [],
      droppedLogCount: 0,
    },
    logSequence: 0,
    logCharacters: 0,
  };
}

export function appendIntegratedLog(
  state: IntegratedServerState,
  rawMessage: string,
  source: DesktopIntegratedServerLog["source"] = "launcher",
): string {
  const message = stripVTControlCharacters(rawMessage)
    .trim()
    .replaceAll(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/gu, "[redacted token]")
    .replaceAll(/(\bBearer\s+)\S+/giu, "$1[redacted]")
    .slice(0, 16_000);
  if (!message) return message;
  state.diagnostics.logs.push({
    id: ++state.logSequence,
    timestamp: DateTime.toEpochMillis(DateTime.nowUnsafe()),
    source,
    message,
  });
  state.logCharacters += message.length;
  while (
    state.diagnostics.logs.length > MAX_LOG_LINES ||
    state.logCharacters > MAX_LOG_CHARACTERS
  ) {
    const removed = state.diagnostics.logs.shift();
    state.logCharacters -= removed?.message.length ?? 0;
    state.diagnostics.droppedLogCount++;
  }
  return message;
}

/**
 * Checks and claims the state in one synchronous step, so two startups cannot
 * overlap. Returns null when the server is already starting, running, or
 * stopping.
 */
function claimStartup(state: IntegratedServerState, startedAt: number) {
  if (state.startup || state.child || state.termination) return null;
  const controller = new AbortController();
  const startup: IntegratedServerStartup = {
    fiber: null,
    done: Deferred.makeUnsafe<undefined>(),
  };
  state.controller = controller;
  state.startup = startup;
  state.diagnostics = {
    ...createIntegratedServerState().diagnostics,
    status: "preparing",
    startedAt,
  };
  state.logCharacters = 0;
  return { controller, startup };
}

/**
 * Starts the server with `operation`. It succeeds with null when the startup
 * is cancelled. The startup runs in its own fiber, so it continues when the
 * caller is interrupted, and only `killIntegratedServerEffect` cancels it.
 */
export function startIntegratedOperation<E, R>(
  state: IntegratedServerState,
  operation: (signal: AbortSignal) => Effect.Effect<string, E, R>,
): Effect.Effect<
  string | null,
  E | IntegratedServerError,
  Exclude<R, Scope.Scope>
> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const startedAt = yield* Clock.currentTimeMillis;
      const claimed = claimStartup(state, startedAt);
      if (claimed === null)
        return yield* IntegratedServerError.make({
          message:
            "The integrated server is already starting, running, or stopping",
        });
      const { controller, startup } = claimed;
      const result = Deferred.makeUnsafe<
        string | null,
        E | IntegratedServerError
      >();

      const prepare = Effect.scoped(
        Effect.gen(function* () {
          const credentials = yield* operation(controller.signal);
          if (state.child?.exitCode !== null || state.child.signalCode !== null)
            return yield* IntegratedServerError.make({
              message: "SoulFire exited before startup completed",
            });
          state.diagnostics.status = "running";
          return credentials;
        }),
      ).pipe(
        Effect.onError((cause) =>
          Effect.gen(function* () {
            if (!controller.signal.aborted) {
              const error = startupFailure(cause);
              state.diagnostics.error =
                error instanceof Error ? error.message : String(error);
              appendIntegratedLog(state, state.diagnostics.error);
            }
            // A failed forced stop already records its own error and status.
            const stopped = yield* Effect.exit(
              terminateIntegratedProcess(state),
            );
            if (Exit.isFailure(stopped)) return;
            state.diagnostics.status = controller.signal.aborted
              ? "stopped"
              : "failed";
            state.diagnostics.exitedAt ??= yield* Clock.currentTimeMillis;
          }),
        ),
      );
      // The fiber records itself before it runs, so a cancellation always
      // finds either the fiber or an aborted signal.
      yield* Effect.forkDetach(
        Effect.uninterruptibleMask((restoreStartup) =>
          Effect.withFiber((fiber) => {
            startup.fiber = fiber;
            return restoreStartup(
              controller.signal.aborted ? Effect.interrupt : prepare,
            );
          }).pipe(
            Effect.exit,
            Effect.flatMap((exit) => {
              state.controller = null;
              state.startup = null;
              return Deferred.done(
                result,
                controller.signal.aborted ? Exit.succeed(null) : exit,
              ).pipe(
                Effect.andThen(
                  Deferred.done(startup.done, Exit.succeed(undefined)),
                ),
              );
            }),
          ),
        ),
      );
      return yield* restore(Deferred.await(result));
    }),
  );
}

/** Cancels a startup and stops the Java process. */
export function killIntegratedServerEffect(
  state: IntegratedServerState,
): Effect.Effect<void, IntegratedServerError> {
  return Effect.gen(function* () {
    const { startup } = state;
    if (!startup && !state.child && !state.termination) return;
    state.diagnostics.status = "stopping";
    const monitor = state.processFiber;
    state.controller?.abort(new Error("Integrated server startup cancelled"));
    // Keep startup occupied until preparation finalizers and process shutdown settle.
    const [termination] = yield* Effect.all(
      [
        Effect.exit(terminateIntegratedProcess(state)),
        startup === null
          ? Effect.void
          : (startup.fiber === null
              ? Effect.void
              : Fiber.interrupt(startup.fiber)
            ).pipe(Effect.andThen(Deferred.await(startup.done))),
      ],
      { concurrency: "unbounded" },
    );
    // The process did not exit, so its monitor would never finish.
    yield* termination;
    if (monitor) yield* Fiber.join(monitor);
    state.diagnostics.status = "stopped";
  });
}

/** Runs `killIntegratedServerEffect` for an IPC handler or app shutdown. */
export function killIntegratedServer(
  state: IntegratedServerState,
): Promise<void> {
  return runMainProcessEffect(killIntegratedServerEffect(state));
}

// Windows has no SIGTERM: Node terminates the process at once, so Java shutdown
// hooks never run. Use the server console's stop command there instead.
function requestGracefulStop(
  child: ChildProcessWithoutNullStreams,
  platform: NodeJS.Platform,
): void {
  if (platform !== "win32") {
    child.kill("SIGTERM");
    return;
  }
  if (child.stdin.writable) {
    // The process can exit before the write lands. The forced stop still follows.
    child.stdin.on("error", () => {});
    child.stdin.write("stop\n");
  }
}

/**
 * Stops the Java process, first gracefully and then by force. Concurrent
 * callers share one shutdown, which continues when a caller is interrupted.
 */
export function terminateIntegratedProcess(
  state: IntegratedServerState,
  gracePeriodMs = 5000,
  platform: NodeJS.Platform = process.platform,
): Effect.Effect<void, IntegratedServerError> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      if (state.termination)
        return yield* restore(Deferred.await(state.termination));
      const child = state.child;
      if (!child) return undefined;
      const termination = Deferred.makeUnsafe<
        undefined,
        IntegratedServerError
      >();
      state.termination = termination;

      const closed = Effect.callback<undefined>((resume) => {
        const finish = () => {
          resume(Effect.undefined);
        };
        child.once("close", finish);
        return Effect.sync(() => child.removeListener("close", finish));
      });
      const terminate = Effect.gen(function* () {
        if (child.exitCode === null && child.signalCode === null)
          requestGracefulStop(child, platform);
        yield* Effect.sleep(gracePeriodMs);
        if (child.exitCode === null && child.signalCode === null) {
          appendIntegratedLog(
            state,
            "Java did not stop gracefully. Forcing it to stop.",
          );
          child.kill("SIGKILL");
        }
        yield* Effect.sleep(5000);
        const message =
          "Java did not exit after a forced stop. Check the process in your system monitor.";
        appendIntegratedLog(state, message);
        state.diagnostics.status = "failed";
        state.diagnostics.error = message;
        return yield* IntegratedServerError.make({ message });
      });
      yield* Effect.forkDetach(
        closed.pipe(
          Effect.raceFirst(terminate),
          Effect.exit,
          Effect.flatMap((exit) => {
            state.termination = null;
            return Deferred.done(termination, exit);
          }),
        ),
      );
      return yield* restore(Deferred.await(termination));
    }),
  );
}

/**
 * Starts the Java process with `spawnChild` and waits until SoulFire reports
 * that it finished loading. The process is tracked before this Effect can be
 * interrupted, so a cancelled startup always stops it. `onSpawned` runs beside
 * the process in its own fiber and starts before the process can emit events.
 */
export function waitForIntegratedServerReady(
  state: IntegratedServerState,
  spawnChild: () => ChildProcessWithoutNullStreams,
  onSpawned: (
    child: ChildProcessWithoutNullStreams,
  ) => Effect.Effect<void> = () => Effect.void,
): Effect.Effect<undefined, Error> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const processStartedAt = yield* Clock.currentTimeMillis;
      const child = spawnChild();
      state.child = child;
      state.diagnostics.status = "starting";
      state.diagnostics.pid = child.pid ?? null;
      state.diagnostics.processStartedAt = processStartedAt;
      const readiness = Deferred.makeUnsafe<undefined, Error>();
      let ready = false;

      // The monitor outlives startup so crash diagnostics and trailing logs remain
      // available after credentials have been returned to the renderer.
      const closed = Deferred.makeUnsafe<undefined>();
      const monitor = Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              const readers = (["stdout", "stderr"] as const).map((source) => {
                const reader = readline.createInterface({
                  input: child[source],
                });
                reader.on("line", (rawLine) => {
                  if (state.child !== child) return;
                  const line = appendIntegratedLog(state, rawLine, source);
                  if (line.includes("Finished loading!")) {
                    ready = true;
                    Deferred.doneUnsafe(readiness, Effect.undefined);
                  }
                });
                return reader;
              });
              const onError = (error: Error) => {
                if (state.child === child)
                  state.diagnostics.error = error.message;
                Deferred.doneUnsafe(readiness, Effect.fail(error));
              };
              const onExit = (
                code: number | null,
                exitSignal: NodeJS.Signals | null,
              ) => {
                if (state.child !== child) return;
                state.diagnostics.exitedAt = DateTime.toEpochMillis(
                  DateTime.nowUnsafe(),
                );
                state.diagnostics.exitCode = code;
                state.diagnostics.exitSignal = exitSignal;
                if (state.diagnostics.status !== "stopping") {
                  state.diagnostics.status = "failed";
                  state.diagnostics.error ??= `Java exited with ${exitSignal ? `signal ${exitSignal}` : `code ${code}`}${ready ? "" : " before SoulFire finished loading"}.`;
                }
                appendIntegratedLog(
                  state,
                  `Java process exited (${exitSignal ?? code ?? "unknown"}).`,
                );
              };
              const onClose = () => {
                if (state.child === child) {
                  state.child = null;
                  state.processFiber = null;
                }
                if (!ready)
                  Deferred.doneUnsafe(
                    readiness,
                    Effect.fail(
                      IntegratedServerError.make({
                        message:
                          state.diagnostics.error ??
                          "SoulFire stopped before it finished loading",
                      }),
                    ),
                  );
                Deferred.doneUnsafe(closed, Effect.undefined);
              };
              child.once("error", onError);
              child.once("exit", onExit);
              child.once("close", onClose);
              return { readers, onError, onExit, onClose };
            }),
            ({ readers, onError, onExit, onClose }) =>
              Effect.gen(function* () {
                // If the monitor is interrupted, reap the child before releasing readers.
                if (
                  state.child === child &&
                  child.exitCode === null &&
                  child.signalCode === null
                )
                  yield* Effect.ignore(terminateIntegratedProcess(state));
                for (const reader of readers) reader.close();
                child.removeListener("error", onError);
                child.removeListener("exit", onExit);
                child.removeListener("close", onClose);
                if (state.child === child) {
                  state.child = null;
                  state.processFiber = null;
                }
              }),
          );
          yield* Deferred.await(closed);
        }),
      );
      // Start at once, so the listeners exist before the process can emit events.
      const processFiber = yield* Effect.forkDetach(monitor, {
        startImmediately: true,
      });
      if (state.child === child) state.processFiber = processFiber;
      yield* Effect.forkDetach(onSpawned(child), { startImmediately: true });
      return yield* restore(Deferred.await(readiness));
    }),
  );
}
