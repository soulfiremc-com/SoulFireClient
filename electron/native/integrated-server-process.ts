import { nowMillis } from "../../src/lib/clock.ts";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { stripVTControlCharacters } from "node:util";
import * as NodeChildProcessSpawner from "@effect/platform-node/NodeChildProcessSpawner";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { type Mac, SecureRandom } from "effect/crypto";
import {
  Cause,
  Clock,
  Schema,
  Deferred,
  Effect,
  Exit,
  Fiber,
  type FileSystem,
  Layer,
  type Path,
  PlatformError,
  Scope,
  Stream,
} from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { type ChildProcess, ChildProcessSpawner } from "effect/process";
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

/**
 * Gives the error that a failed call reported. Wrapped preparation, call and
 * platform errors give their original Node or Electron error, so the renderer
 * and the logs see the same message as with the Node APIs.
 */
export function originalError(error: unknown): unknown {
  let current = error;
  while (
    Schema.is(IntegratedServerPreparationError)(current) ||
    Schema.is(MainProcessCallError)(current) ||
    (PlatformError.isPlatformError(current) && current.cause !== undefined)
  )
    current = current.cause;
  return current;
}

function startupFailure(cause: Cause.Cause<unknown>): unknown {
  return cause.pipe(Cause.squash, originalError);
}

/** The Effect platform services that main process code uses. */
export type MainProcessServices =
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | SecureRandom.SecureRandom
  | Mac.Mac
  | Path.Path;

/** Node and fetch implementations of the main process platform services. */
export const mainProcessLayer: Layer.Layer<MainProcessServices> =
  NodeChildProcessSpawner.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        FetchHttpClient.layer,
        NodeFileSystem.layer,
        NodePath.layer,
        NodeCrypto.layerMac,
        SecureRandom.layerWebCrypto,
      ),
    ),
  );

/**
 * Runs a main process Effect for an Electron IPC handler, protocol handler, or
 * app lifecycle callback, with the Node platform services. A failure rejects
 * with the squashed error. A failed preparation step, `MainProcessCallError`
 * or platform call rejects with its original error, so the renderer and the
 * logs see the same message as before.
 */
export function runMainProcessEffect<A, E>(
  effect: Effect.Effect<A, E, MainProcessServices>,
): Promise<A> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- The main process entry point: Electron IPC, protocol and lifecycle callbacks must return Promises, and all of them run their Effects here.
  return Effect.runPromise(
    effect.pipe(
      Effect.mapError((failure) => {
        const cause = originalError(failure);
        return cause instanceof Error
          ? cause
          : MainProcessCallError.make({ cause });
      }),
      Effect.provide(mainProcessLayer),
    ),
  );
}

const MAX_LOG_LINES = 2000;
const MAX_LOG_CHARACTERS = 1_000_000;

/** A running startup. Its fiber is set once the startup begins to run. */
interface IntegratedServerStartup {
  fiber: Fiber.Fiber<unknown, unknown> | null;
  readonly done: Deferred.Deferred<undefined>;
}

/** The Java process of the integrated server. */
export interface IntegratedProcess {
  readonly pid: number;
  readonly handle: ChildProcessSpawner.ChildProcessHandle;
  /** False once the process has exited. */
  running: boolean;
  /** Completes once the process has exited and its output has ended. */
  readonly closed: Deferred.Deferred<undefined>;
}

export interface IntegratedServerState {
  readonly scope: Effect.Effect<Scope.Closeable>;
  child: IntegratedProcess | null;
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
  let lifetime: Scope.Closeable | undefined;
  return {
    scope: Effect.suspend(() =>
      lifetime
        ? Effect.succeed(lifetime)
        : Scope.make().pipe(Effect.map((scope) => (lifetime ??= scope))),
    ),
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
    timestamp: nowMillis(),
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
function claimStartup(
  state: IntegratedServerState,
  startedAt: number,
  done: Deferred.Deferred<undefined>,
) {
  if (state.startup || state.child || state.termination) return null;
  const controller = new AbortController();
  const startup: IntegratedServerStartup = {
    fiber: null,
    done,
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
      const done = yield* Deferred.make<undefined>();
      const claimed = claimStartup(state, startedAt, done);
      if (claimed === null)
        return yield* IntegratedServerError.make({
          message:
            "The integrated server is already starting, running, or stopping",
        });
      const { controller, startup } = claimed;
      const result = yield* Deferred.make<
        string | null,
        E | IntegratedServerError
      >();

      const prepare = Effect.scoped(
        Effect.gen(function* () {
          const credentials = yield* operation(controller.signal);
          if (state.child === null || !state.child.running)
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
      const lifetime = yield* state.scope;
      yield* Effect.forkIn(lifetime)(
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

/**
 * Sends a signal to the process. The kill keeps running beside the caller,
 * because it waits for the process to exit. A process that already exited
 * cannot be signalled, so a failure is ignored.
 */
function signalProcess(child: IntegratedProcess, signal: ChildProcess.Signal) {
  return Effect.forkChild(
    child.handle
      .kill({ killSignal: signal })
      .pipe(
        Effect.catch((error) =>
          Effect.logDebug("Java signal could not be sent", signal, error),
        ),
      ),
    { startImmediately: true },
  );
}

const stopCommand = new TextEncoder().encode("stop\n");

// Windows has no SIGTERM: the process is terminated at once, so Java shutdown
// hooks never run. Use the server console's stop command there instead.
function requestGracefulStop(
  child: IntegratedProcess,
  platform: NodeJS.Platform,
) {
  if (platform !== "win32") return signalProcess(child, "SIGTERM");
  // The process can exit before the write lands. The forced stop still follows.
  return Effect.forkChild(
    Stream.make(stopCommand).pipe(
      Stream.run(child.handle.stdin),
      Effect.catch(() =>
        Effect.logDebug("Java exited before receiving the stop command"),
      ),
    ),
    { startImmediately: true },
  );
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
      const termination = yield* Deferred.make<
        undefined,
        IntegratedServerError
      >();
      if (state.termination)
        return yield* restore(Deferred.await(state.termination));
      const child = state.child;
      if (!child) return undefined;

      state.termination = termination;

      const terminate = Effect.gen(function* () {
        if (child.running) yield* requestGracefulStop(child, platform);
        yield* Effect.sleep(gracePeriodMs);
        if (child.running) {
          appendIntegratedLog(
            state,
            "Java did not stop gracefully. Forcing it to stop.",
          );
          yield* signalProcess(child, "SIGKILL");
        }
        yield* Effect.sleep(5000);
        const message =
          "Java did not exit after a forced stop. Check the process in your system monitor.";
        appendIntegratedLog(state, message);
        state.diagnostics.status = "failed";
        state.diagnostics.error = message;
        return yield* IntegratedServerError.make({ message });
      });
      const lifetime = yield* state.scope;
      yield* Effect.forkIn(lifetime)(
        child.closed.pipe(
          Deferred.await,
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

/** Gives the error that a failed spawn reported, such as a missing Java. */
function spawnFailure(error: PlatformError.PlatformError): Error {
  return error.cause instanceof Error ? error.cause : error;
}

/**
 * Starts the Java process from `command` and waits until SoulFire reports that
 * it finished loading. The process is tracked before this Effect can be
 * interrupted, so a cancelled startup always stops it. `onSpawned` runs beside
 * the process in its own fiber and starts before the process output is read.
 */
export function waitForIntegratedServerReady<R = never>(
  state: IntegratedServerState,
  command: ChildProcess.Command,
  onSpawned: (child: IntegratedProcess) => Effect.Effect<void, never, R> = () =>
    Effect.void,
): Effect.Effect<
  undefined,
  Error,
  ChildProcessSpawner.ChildProcessSpawner | R
> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      state.diagnostics.status = "starting";
      state.diagnostics.processStartedAt = yield* Clock.currentTimeMillis;
      // The process belongs to the monitor below, which outlives startup.
      const scope = yield* Scope.make();
      const handle = yield* spawner.spawn(command).pipe(
        Scope.provide(scope),
        Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
        Effect.mapError((error) => {
          const failure = spawnFailure(error);
          state.diagnostics.error = failure.message;
          return failure;
        }),
      );
      const child: IntegratedProcess = {
        pid: handle.pid,
        handle,
        running: true,
        closed: yield* Deferred.make<undefined>(),
      };
      state.child = child;
      state.diagnostics.pid = child.pid;
      const readiness = yield* Deferred.make<undefined, Error>();
      let ready = false;

      const readLines = (source: "stdout" | "stderr") =>
        handle[source].pipe(
          Stream.decodeText,
          Stream.splitLines,
          Stream.runForEach((rawLine) =>
            Effect.gen(function* () {
              if (state.child !== child) return;
              const line = appendIntegratedLog(state, rawLine, source);
              if (line.includes("Finished loading!")) {
                ready = true;
                yield* Deferred.succeed(readiness, undefined);
              }
            }),
          ),
          Effect.catch((error) =>
            Effect.logWarning(
              "Could not read the Java process output",
              source,
              error,
            ),
          ),
        );
      const recordExit = (
        exit: Exit.Exit<
          ChildProcessSpawner.ExitStatus,
          PlatformError.PlatformError
        >,
      ) =>
        Effect.gen(function* () {
          child.running = false;
          if (state.child !== child) return;
          const status = Exit.isSuccess(exit) ? exit.value : null;
          const code = status?._tag === "Exited" ? status.code : null;
          const exitSignal = status?._tag === "Signaled" ? status.signal : null;
          state.diagnostics.exitedAt = yield* Clock.currentTimeMillis;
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
        });
      const recordClose = Effect.gen(function* () {
        if (state.child === child) {
          state.child = null;
          state.processFiber = null;
        }
        if (!ready)
          yield* Deferred.fail(
            readiness,

            IntegratedServerError.make({
              message:
                state.diagnostics.error ??
                "SoulFire stopped before it finished loading",
            }),
          );
        yield* Deferred.succeed(child.closed, undefined);
      });
      const awaitExit = Effect.exit(handle.exitStatus).pipe(
        Effect.flatMap(recordExit),
      );

      // The monitor outlives startup so crash diagnostics and trailing logs remain
      // available after credentials have been returned to the renderer.
      const monitor = Effect.gen(function* () {
        const readers = yield* Effect.forkChild(
          Effect.all([readLines("stdout"), readLines("stderr")], {
            concurrency: "unbounded",
            discard: true,
          }),
          { startImmediately: true },
        );
        yield* awaitExit;
        // The process closes once its output ends too.
        yield* Fiber.await(readers);
        yield* recordClose;
      }).pipe(
        // If the monitor is interrupted, reap the child before releasing it.
        Effect.onInterrupt(() =>
          state.child === child && child.running
            ? Effect.forkChild(awaitExit.pipe(Effect.andThen(recordClose)), {
                startImmediately: true,
              }).pipe(
                Effect.andThen(
                  terminateIntegratedProcess(state).pipe(
                    Effect.catch((error) =>
                      Effect.logError(
                        "Interrupted server failed to stop",
                        error.message,
                      ),
                    ),
                  ),
                ),
              )
            : Effect.void,
        ),
        Effect.ensuring(
          Effect.gen(function* () {
            if (state.child === child) {
              state.child = null;
              state.processFiber = null;
            }
            yield* Deferred.succeed(child.closed, undefined);
            // Closing the scope would otherwise wait for a process that
            // survived a forced stop.
            if (child.running)
              yield* handle.unref.pipe(
                Effect.catch(() =>
                  Effect.logWarning("Could not unref the Java process"),
                ),
              );
            yield* Scope.close(scope, Exit.void);
          }),
        ),
      );
      // Start at once, so the output is read from the start.
      const lifetime = yield* state.scope;
      const processFiber = yield* Effect.forkIn(monitor, lifetime, {
        startImmediately: true,
      });
      if (state.child === child) state.processFiber = processFiber;
      yield* Effect.forkIn(onSpawned(child), lifetime, {
        startImmediately: true,
      });
      return yield* restore(Deferred.await(readiness));
    }),
  );
}
