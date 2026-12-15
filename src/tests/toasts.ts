import { toast } from "sonner";

// Sonner announces dismissals on the next frame. Bun has no frames.
if (!("requestAnimationFrame" in globalThis)) {
  Object.assign(globalThis, {
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      queueMicrotask(() => {
        callback(performance.now());
      });
      return 0;
    },
  });
}

/**
 * Dismisses every toast. Sonner keeps one toast store for the whole test
 * process, and a toast with a fixed id, such as the demo notice, is updated
 * where it is instead of moving to the end.
 */
export function clearToasts() {
  for (const shown of toast.getToasts()) toast.dismiss(shown.id);
}
