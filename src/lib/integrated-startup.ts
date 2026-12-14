import { Cause, Console, Effect, Exit } from "effect";
import type { DesktopIntegratedServerCredentials } from "@/lib/desktop-api";
import { appManagedRuntime } from "@/lib/runtime.ts";

export interface IntegratedStartupCallbacks {
  onReady: (credentials: DesktopIntegratedServerCredentials) => Promise<void>;
  onError: () => void;
}

interface Attempt extends IntegratedStartupCallbacks {
  cancelled: boolean;
  done: Promise<void>;
}

const call = <A>(operation: () => Promise<A>) =>
  Effect.suspend(() => {
    try {
      const promise = operation();
      return Effect.promise(() => promise);
    } catch (error) {
      return Effect.die(error);
    }
  });

/**
 * Runs one local server startup at a time. Cancelling stops the process and
 * drops the result, so a server that finishes starting after the user
 * cancelled does not sign them in.
 */
export function createIntegratedStartup(api: {
  kill: () => Promise<void>;
  /** Resolves null when another window or process stopped the startup. */
  run: () => Promise<DesktopIntegratedServerCredentials | null>;
}) {
  let current: Attempt | null = null;

  const runAttempt = (attempt: Attempt) =>
    Effect.gen(function* () {
      const outcome = yield* Effect.exit(
        Effect.gen(function* () {
          // Stop a server left over from an earlier session first.
          yield* call(() => api.kill());
          if (attempt.cancelled) return undefined;
          const credentials = yield* call(() => api.run());
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- cancel() sets this while run() waits
          if (attempt.cancelled) return undefined;
          if (credentials === null) {
            attempt.onError();
            return undefined;
          }
          yield* call(() => attempt.onReady(credentials));
          return undefined;
        }),
      );
      if (Exit.isFailure(outcome) && !attempt.cancelled) {
        // The failure card explains this, with recovery actions.
        yield* Console.error(outcome.cause.pipe(Cause.squash));
        attempt.onError();
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (current === attempt) current = null;
        }),
      ),
    );

  return {
    /** Starts the server. A call while a startup runs does nothing. */
    start(callbacks: IntegratedStartupCallbacks) {
      if (current) return;
      const attempt: Attempt = {
        ...callbacks,
        cancelled: false,
        done: Promise.resolve(),
      };
      current = attempt;
      // oxlint-disable-next-line eslint/no-restricted-properties -- start() is called from React event handlers and startup callbacks, which have no Effect runtime.
      attempt.done = appManagedRuntime.runPromise(runAttempt(attempt));
    },
    /**
     * Stops the running startup and waits until it ends. If the process cannot
     * be stopped, the startup keeps reporting its result and this rejects.
     */
    cancel(): Promise<void> {
      const attempt = current;
      if (attempt) attempt.cancelled = true;
      // oxlint-disable-next-line eslint/no-restricted-properties -- cancel() returns a Promise to the launcher's Cancel button and to the welcome atom's externalCall.
      return appManagedRuntime.runPromise(
        Effect.gen(function* () {
          const outcome = yield* Effect.exit(call(() => api.kill()));
          if (Exit.isFailure(outcome)) {
            if (attempt) {
              attempt.cancelled = false;
              // The attempt already ended and dropped its result, so report a
              // failure instead of leaving the user on the loading screen.
              if (current !== attempt) attempt.onError();
            }
            return yield* Effect.failCause(outcome.cause);
          }
          if (attempt) yield* Effect.promise(() => attempt.done);
          return undefined;
        }),
      );
    },
  };
}

export type IntegratedStartup = ReturnType<typeof createIntegratedStartup>;
