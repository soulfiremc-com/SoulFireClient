import { Effect } from "effect";
import { forkApp } from "@/lib/runtime.ts";

/** How long a settings field waits after the last edit before it saves. */
export const SETTING_SAVE_DELAY_MS = 400;

/**
 * Holds the latest edit and commits it once typing pauses. A flush commits a
 * held edit at once, so blur, Enter, and unmount never drop what was typed.
 */
export class DebouncedCommit<T> {
  readonly #delayMs: number;
  #timer: AbortController | undefined;
  #held: { value: T; commit: (value: T) => void } | undefined;

  constructor(delayMs: number) {
    this.#delayMs = delayMs;
  }

  schedule(value: T, commit: (value: T) => void) {
    this.#held = { value, commit };
    this.#timer?.abort();
    const timer = new AbortController();
    this.#timer = timer;
    forkApp(
      Effect.sleep(this.#delayMs).pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (this.#timer !== timer) return;
            this.#timer = undefined;
            this.flush();
          }),
        ),
      ),
      { signal: timer.signal },
    );
  }

  flush() {
    const held = this.#held;
    this.cancel();
    held?.commit(held.value);
  }

  cancel() {
    this.#timer?.abort();
    this.#timer = undefined;
    this.#held = undefined;
  }
}

/**
 * Flushes the saver when the page is hidden or unloaded, and once more when
 * the returned cleanup runs. Returns the cleanup.
 */
export function flushWhenPageHides(
  saver: { flush: () => void },
  target: Pick<
    Document,
    "addEventListener" | "removeEventListener" | "visibilityState"
  > = document,
  pageTarget: Pick<
    Window,
    "addEventListener" | "removeEventListener"
  > = globalThis,
): () => void {
  const onVisibilityChange = () => {
    if (target.visibilityState === "hidden") saver.flush();
  };
  const onPageHide = () => {
    saver.flush();
  };
  target.addEventListener("visibilitychange", onVisibilityChange);
  pageTarget.addEventListener("pagehide", onPageHide);
  return () => {
    target.removeEventListener("visibilitychange", onVisibilityChange);
    pageTarget.removeEventListener("pagehide", onPageHide);
    saver.flush();
  };
}
