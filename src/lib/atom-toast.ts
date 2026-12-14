import { Cause, Console, Effect, Exit } from "effect";
import { toast } from "sonner";
import { toastDemoReadOnly, toastError } from "@/lib/error-toast.ts";
import { isDemoReadOnlyError } from "@/lib/instance-mutations.ts";

export type ToastText =
  | string
  | { readonly message: string; readonly description?: string | undefined };

export interface ProgressToastMessages<A> {
  readonly loading: () => string;
  readonly success: (value: A) => string;
  readonly error: (error: unknown) => ToastText;
  /** Whether to log the failure. Expected failures, such as conflicts, skip it. */
  readonly logError?: (error: unknown) => boolean;
}

const settleToast = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  loading: () => string,
  onSuccess: (value: A, id: string | number) => void,
  onFailure: (error: unknown, id: string | number) => Effect.Effect<void>,
) =>
  Effect.suspend(() => {
    const id = toast.loading(loading());
    return effect.pipe(
      Effect.onExit((exit) => {
        if (Exit.isSuccess(exit))
          return Effect.sync(() => {
            onSuccess(exit.value, id);
          });
        if (Cause.hasInterruptsOnly(exit.cause))
          return Effect.sync(() => {
            toast.dismiss(id);
          });
        return onFailure(Cause.squash(exit.cause), id);
      }),
    );
  });

/**
 * Like `toast.promise` for an effect: a loading toast that turns into the
 * success or error toast. An interrupted effect closes the loading toast.
 */
export const withProgressToast =
  <A>(messages: ProgressToastMessages<A>) =>
  <E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    settleToast(
      effect,
      messages.loading,
      (value, id) => {
        toast.success(messages.success(value), { id });
      },
      (error, id) =>
        Effect.gen(function* () {
          if (messages.logError?.(error) ?? true) yield* Console.error(error);
          const text = messages.error(error);
          yield* Effect.sync(() => {
            if (typeof text === "string") toast.error(text, { id });
            else
              toast.error(text.message, { id, description: text.description });
          });
        }),
    );

/**
 * Like `toastMutation` for an effect. A demo write closes the loading toast
 * and shows the demo notice instead of an error.
 */
export const withMutationToast =
  (messages: {
    readonly loading: () => string;
    readonly success: () => string;
    readonly error: () => string;
  }) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    settleToast(
      effect,
      messages.loading,
      (_value, id) => {
        toast.success(messages.success(), { id });
      },
      (error, id) =>
        Effect.sync(() => {
          if (isDemoReadOnlyError(error)) {
            toast.dismiss(id);
            toastDemoReadOnly();
            return;
          }
          toastError(messages.error(), error, { id });
        }),
    );

/**
 * Shows the demo notice for a rejected demo write. The mutation cache showed
 * it for writes that ran as TanStack Query mutations.
 */
export const reportDemoWrite = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isDemoReadOnlyError(error) ? Effect.sync(toastDemoReadOnly) : Effect.void,
    ),
  );
