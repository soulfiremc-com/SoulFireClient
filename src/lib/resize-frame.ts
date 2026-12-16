/** Layout writes during ResizeObserver delivery can trigger another layout pass.
 * Coalesce them into one update on the next frame and cancel on unmount.
 */
export function resizeFrame(update: () => void) {
  let pending: number | undefined;
  return {
    schedule: () => {
      if (pending !== undefined) return;
      pending = requestAnimationFrame(() => {
        pending = undefined;
        update();
      });
    },
    cancel() {
      if (pending !== undefined) cancelAnimationFrame(pending);
      pending = undefined;
    },
  };
}
