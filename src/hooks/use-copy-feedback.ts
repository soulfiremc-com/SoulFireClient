import { useCallback, useState } from "react";
import { useDelayedCall } from "@/hooks/use-delayed-call.ts";

/**
 * Tracks which copy control was used last so it can show a check mark near
 * the click. A toast alone appears far from small copy buttons.
 */
export function useCopyFeedback(durationMs = 2000) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const later = useDelayedCall();
  const markCopied = useCallback(
    (key: string) => {
      setCopiedKey(key);
      later({
        delay: durationMs,
        run: () => {
          setCopiedKey(null);
        },
      });
    },
    [durationMs, later],
  );
  return [copiedKey, markCopied] as const;
}
