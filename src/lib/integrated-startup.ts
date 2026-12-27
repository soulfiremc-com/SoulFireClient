import { Cause, Clock, Effect, Exit, Fiber } from "effect";
import type { DesktopIntegratedServerCredentials } from "@/lib/desktop-api";
import {
  launcherFailure,
  type LauncherFailure,
  type StartupDiagnostics,
} from "./launcher-startup";
import { forkApp } from "@/lib/runtime.ts";
import { externalCall, type ExternalCallError } from "@/lib/external-call.ts";

export interface IntegratedStartupCallbacks {
  onReady: (credentials: DesktopIntegratedServerCredentials) => Promise<void>;
  onStart?: () => void;
  onSignedIn?: () => void;
  onError: (failure: LauncherFailure) => void;
}

interface Attempt extends IntegratedStartupCallbacks {
  cancelled: boolean;
  fiber?: Fiber.Fiber<void>;
}

const wasCancelled = (attempt: Attempt) => attempt.cancelled;

function failureMessage(cause: Cause.Cause<ExternalCallError>) {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : "";
}

/**
 * Runs one local server startup at a time. Cancelling stops the process and
 * drops the result, so a server that finishes starting after the user
 * cancelled does not sign them in.
 */
export function createIntegratedStartup(api: {
  kill: Effect.Effect<void, ExternalCallError>;
  diagnostics?: Effect.Effect<StartupDiagnostics, ExternalCallError>;
  /** Returns null when another window or process stopped the startup. */
  run: Effect.Effect<
    DesktopIntegratedServerCredentials | null,
    ExternalCallError
  >;
}) {
  let current: Attempt | null = null;

  const runAttempt = (attempt: Attempt) =>
    Effect.gen(function* () {
      const startedAt = yield* Clock.currentTimeMillis;
      attempt.onStart?.();
      const stopped = yield* Effect.exit(api.kill);
      if (attempt.cancelled) return;
      if (Exit.isFailure(stopped)) {
        attempt.onError(launcherFailure("stop", failureMessage(stopped.cause)));
        return;
      }
      const result = yield* Effect.exit(api.run);
      if (wasCancelled(attempt)) return;
      if (Exit.isFailure(result) || result.value === null) {
        const message = Exit.isFailure(result)
          ? failureMessage(result.cause)
          : "";
        // A missing diagnostics bridge must not strand the user on the spinner.
        // Query the process once, outside the UI's polling cache, before allowing retry.
        const diagnostics = api.diagnostics
          ? yield* api.diagnostics.pipe(
              Effect.timeout("1 second"),
              Effect.orElseSucceed(() => undefined),
            )
          : undefined;
        if (wasCancelled(attempt)) return;
        const latest =
          diagnostics?.startedAt != null && diagnostics.startedAt >= startedAt
            ? diagnostics
            : undefined;
        attempt.onError(launcherFailure("run", message, latest));
        return;
      }
      const credentials = result.value;
      const signedIn = yield* Effect.exit(
        externalCall(() => attempt.onReady(credentials)),
      );
      if (wasCancelled(attempt)) return;
      if (Exit.isFailure(signedIn)) {
        attempt.onError(
          launcherFailure("sign-in", failureMessage(signedIn.cause)),
        );
        return;
      }
      attempt.onSignedIn?.();
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (current === attempt) current = null;
        }),
      ),
    );

  return {
    /**
     * Starts the server. A call while a startup runs does nothing. The startup
     * runs on its own fiber, so it outlives the caller.
     */
    start: (callbacks: IntegratedStartupCallbacks) =>
      Effect.sync(() => {
        if (current) return;
        const attempt: Attempt = { ...callbacks, cancelled: false };
        current = attempt;
        attempt.fiber = forkApp(runAttempt(attempt));
      }),
    /**
     * Stops the running startup and waits until it ends. If the process cannot
     * be stopped, the startup keeps reporting its result and this fails.
     */
    cancel: Effect.gen(function* () {
      const attempt = current;
      if (attempt) attempt.cancelled = true;
      const outcome = yield* Effect.exit(api.kill);
      if (Exit.isFailure(outcome)) {
        if (attempt) {
          attempt.cancelled = false;
          // The attempt already ended and dropped its result, so report a
          // failure instead of leaving the user on the loading screen.
          if (current !== attempt)
            attempt.onError(
              launcherFailure("stop", failureMessage(outcome.cause)),
            );
        }
        return yield* Effect.failCause(outcome.cause);
      }
      if (attempt?.fiber) yield* Fiber.await(attempt.fiber);
      return undefined;
    }),
  };
}

export type IntegratedStartup = ReturnType<typeof createIntegratedStartup>;
