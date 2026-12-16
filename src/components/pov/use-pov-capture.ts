import { forkApp } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Console, Cause, Effect, Schema } from "effect";
import { type RefObject, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { desktop, isDesktopApp, isMac } from "@/lib/desktop";
import { lockPovPointer, PovPointerLockError } from "@/lib/pov-pointer-lock";
import type { PovSession } from "@/lib/pov-session";
import type { PovPlayerStore } from "@/stores/pov-player-store";
import { useLatestEffect } from "@/hooks/use-latest-effect.ts";

/** The desktop app could not capture the keyboard and mouse for the POV. */
class PovNativeCaptureError extends TaggedFailure<
  PovNativeCaptureError,
  { readonly brand: unique symbol }
>()("PovNativeCaptureError", {
  message: Schema.String,
}) {}

class PovFullscreenError extends TaggedFailure<
  PovFullscreenError,
  { readonly brand: unique symbol }
>()("PovFullscreenError", {}) {}

export type KeyboardCapture = Navigator & {
  keyboard?: { lock: (keys?: string[]) => Promise<void>; unlock: () => void };
};

/** Keys that Keyboard Lock keeps from the browser so Minecraft receives them. */
export const POV_LOCKED_KEYS = [
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "Tab",
  "Space",
  "Escape",
];

export const POV_RELEASE_SHORTCUT = isMac ? "Cmd+Shift+G" : "Ctrl+Shift+G";

export function usePovCapture({
  playerStore,
  sessionRef,
  canvas,
  canvasRef,
  rootRef,
  textInputRef,
  touch,
  connected,
  toasterId,
}: {
  playerStore: PovPlayerStore;
  sessionRef: RefObject<PovSession | null>;
  canvas: HTMLCanvasElement | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  rootRef: RefObject<HTMLDivElement | null>;
  textInputRef: RefObject<HTMLTextAreaElement | null>;
  touch: boolean;
  connected: boolean;
  toasterId: string;
}) {
  const { t } = useTranslation("instance");
  const actions = playerStore.actions;
  const nativeCaptureTarget = useRef<"pov" | undefined>(undefined);
  // Mouse buttons pressed on the view. A release forgets them.
  const heldMouseButtonsRef = useRef(new Set<number>());

  const release = useCallback(() => {
    heldMouseButtonsRef.current.clear();
    actions.releaseCapture();
    toast.dismiss(toasterId);
    sessionRef.current?.capture(false);
    const textInput = textInputRef.current;
    if (textInput) {
      textInput.value = "";
      textInput.blur();
    }
    if (isDesktopApp())
      forkApp(
        externalCall(() =>
          desktop.pov.setCaptured(false, nativeCaptureTarget.current),
        ).pipe(Effect.catch((error) => Console.error(error.cause))),
      );
    const doc = canvasRef.current?.ownerDocument;
    if (doc?.pointerLockElement) doc.exitPointerLock();
    if (doc?.fullscreenElement === rootRef.current && doc.fullscreenElement) {
      forkApp(
        externalCall(() => doc.exitFullscreen()).pipe(
          Effect.catch(() =>
            Effect.logDebug("The browser declined to exit fullscreen"),
          ),
        ),
      );
    }
    const navigator = doc?.defaultView?.navigator as
      | KeyboardCapture
      | undefined;
    navigator?.keyboard?.unlock();
  }, [toasterId, actions, sessionRef, textInputRef, canvasRef, rootRef]);

  const captureRunner = useLatestEffect();
  const fullscreenRunner = useLatestEffect();

  // Starts during the click or key press, because the pointer lock and the
  // desktop bridge must request the locks during that event.
  const captureEffect = () =>
    Effect.suspend(() => {
      if (!canvas || !connected || !canvas.ownerDocument.hasFocus())
        return Effect.void;
      const attempt = actions.beginCapture();
      if (attempt === null) return Effect.void;
      const isCurrent = () => actions.isCurrentCapture(attempt);
      return Effect.gen(function* () {
        nativeCaptureTarget.current =
          canvas.ownerDocument === document ? undefined : "pov";
        if (isDesktopApp())
          yield* Effect.tryPromise({
            try: () =>
              desktop.pov.setCaptured(true, nativeCaptureTarget.current),
            catch: (cause) =>
              PovNativeCaptureError.make({
                message: cause instanceof Error ? cause.message : "",
              }),
          });
        if (!isCurrent()) return;
        if (!touch) {
          if (playerStore.get().screenOpen)
            textInputRef.current?.focus({ preventScroll: true });
          else yield* lockPovPointer(canvas);
        }
        if (!isCurrent()) return;
        if (canvasRef.current !== canvas || !actions.completeCapture(attempt)) {
          release();
          return;
        }
        sessionRef.current?.capture(true);
        if (!touch)
          toast.info(
            t("instance:bots.pov.releaseHint", {
              shortcut: POV_RELEASE_SHORTCUT,
            }),
            {
              id: toasterId,
              toasterId,
              duration: 4000,
              style: { pointerEvents: "none" },
            },
          );
        const navigator = canvas.ownerDocument.defaultView?.navigator as
          | KeyboardCapture
          | undefined;
        // Where supported, allow Minecraft to receive Escape in fullscreen.
        forkApp(
          externalCall(
            () =>
              navigator?.keyboard?.lock(POV_LOCKED_KEYS) ?? Promise.resolve(),
          ).pipe(
            Effect.catch(() =>
              Effect.logDebug("The browser declined keyboard lock"),
            ),
          ),
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (Cause.hasInterruptsOnly(cause) || !isCurrent()) return;
            cause.pipe(Cause.squash, captureFailed);
          }),
        ),
      );
    });

  function captureFailed(error: unknown) {
    release();
    actions.setCaptureError(captureErrorMessage(error));
  }

  function captureErrorMessage(error: unknown) {
    if (Schema.is(PovPointerLockError)(error)) {
      if (error.reason === "cooldown")
        return t("instance:bots.pov.captureCooldown");
      if (error.reason === "timeout")
        return t("instance:bots.pov.captureTimeout");
      return t("instance:bots.pov.captureHint");
    }
    return error instanceof Error
      ? `${error.message} ${t("instance:bots.pov.captureHint")}`
      : t("instance:bots.pov.captureHint");
  }

  function capture() {
    captureRunner.run(captureEffect());
  }

  // The fullscreen button's click handler calls this. Raw pointer input may
  // need an asynchronous fallback, so capture finishes before fullscreen
  // consumes the gesture needed by that retry.
  function toggleFullscreen() {
    fullscreenRunner.run(
      Effect.gen(function* () {
        const root = rootRef.current;
        if (!root) return;
        if (root.ownerDocument.fullscreenElement)
          yield* Effect.tryPromise({
            try: () => root.ownerDocument.exitFullscreen(),
            catch: () => PovFullscreenError.make({}),
          });
        else {
          if (connected) yield* captureEffect();
          yield* Effect.tryPromise({
            try: () => root.requestFullscreen(),
            catch: () => PovFullscreenError.make({}),
          });
        }
      }).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            toast.error(t("instance:bots.pov.fullscreenUnavailable"), {
              toasterId,
            });
          }),
        ),
      ),
    );
  }

  return {
    release,
    capture,
    captureFailed,
    toggleFullscreen,
    heldMouseButtonsRef,
  };
}
