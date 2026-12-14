import * as React from "react";
import { useCallbackRef } from "@/hooks/use-callback-ref";
import { useDelayedCall } from "@/hooks/use-delayed-call.ts";

export function useDebouncedCallback<T extends (...args: never[]) => unknown>(
  callback: T,
  delay: number,
) {
  const handleCallback = useCallbackRef(callback);
  const later = useDelayedCall();

  return React.useCallback(
    (...args: Parameters<T>) => {
      later({
        delay,
        run: () => {
          handleCallback(...args);
        },
      });
    },
    [handleCallback, delay, later],
  );
}
