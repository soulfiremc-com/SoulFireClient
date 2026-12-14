import { Cause, Console, Effect, Exit, Fiber } from "effect";
import type { DesktopIntegratedServerCredentials } from "@/lib/desktop-api";
import { externalCall } from "@/lib/external-call.ts";

export interface IntegratedStartupCallbacks {
  onReady: (credentials: DesktopIntegratedServerCredentials) => Promise<void>;
  onError: () => void;
}

interface Attempt extends IntegratedStartupCallbacks {
  cancelled: boolean;
  fiber?: Fiber.Fiber<void>;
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
    /**
     * Starts the server. A call while a startup runs does nothing. The startup
     * runs on its own fiber, so it outlives the caller.
     */
    start: (callbacks: IntegratedStartupCallbacks) =>
      Effect.gen(function* () {
        if (current) return;
        const attempt: Attempt = { ...callbacks, cancelled: false };
        current = attempt;
        attempt.fiber = yield* Effect.forkDetach(runAttempt(attempt));
      }),
    /**
     * Stops the running startup and waits until it ends. If the process cannot
     * be stopped, the startup keeps reporting its result and this fails.
     */
    cancel: Effect.gen(function* () {
      const attempt = current;
      if (attempt) attempt.cancelled = true;
      const outcome = yield* Effect.exit(externalCall(() => api.kill()));
      if (Exit.isFailure(outcome)) {
        if (attempt) {
          attempt.cancelled = false;
          // The attempt already ended and dropped its result, so report a
          // failure instead of leaving the user on the loading screen.
          if (current !== attempt) attempt.onError();
        }
        return yield* Effect.failCause(outcome.cause);
      }
      if (attempt?.fiber) yield* Fiber.await(attempt.fiber);
      return undefined;
    }),
  };
}

export type IntegratedStartup = ReturnType<typeof createIntegratedStartup>;
