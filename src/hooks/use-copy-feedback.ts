import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Tracks which copy control was used last so it can show a check mark near
 * the click. A toast alone appears far from small copy buttons.
 */
export function useCopyFeedback(durationMs = 2000) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      globalThis.clearTimeout(timer.current);
    },
    [],
  );
  const markCopied = useCallback(
    (key: string) => {
      globalThis.clearTimeout(timer.current);
      setCopiedKey(key);
      timer.current = globalThis.setTimeout(() => {
        setCopiedKey(null);
      }, durationMs);
    },
    [durationMs],
  );
  return [copiedKey, markCopied] as const;
}
