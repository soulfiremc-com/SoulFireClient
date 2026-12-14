import type { Duration } from "effect";
import { useState } from "react";
import { useRepeatingCall } from "@/hooks/use-repeating-call.ts";
import { nowMillis } from "@/lib/clock.ts";

/**
 * The current time in epoch milliseconds. It updates after every interval
 * while `enabled` is true.
 */
export function useNow(every: Duration.Input, enabled = true): number {
  const [now, setNow] = useState(nowMillis);
  useRepeatingCall(
    every,
    () => {
      setNow(nowMillis());
    },
    enabled,
  );
  return now;
}
