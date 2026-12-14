import { useAtomSet } from "@effect/atom-react";
import { type Duration, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { useEffect, useState } from "react";
import { useCallbackRef } from "@/hooks/use-callback-ref";

export interface RepeatingCall {
  readonly every: Duration.Input;
  readonly run: () => void;
}

/** Runs a call after every interval until it is interrupted. */
export const makeRepeatingCallAtom = () =>
  Atom.fn(({ every, run }: RepeatingCall) =>
    Effect.sync(run).pipe(Effect.delay(every), Effect.forever),
  );

/** Calls `run` after every interval while `enabled` is true. */
export function useRepeatingCall(
  every: Duration.Input,
  run: () => void,
  enabled = true,
) {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [atom] = useState(makeRepeatingCallAtom);
  const set = useAtomSet(atom);
  const handleRun = useCallbackRef(run);
  useEffect(() => {
    if (!enabled) return undefined;
    set({ every, run: handleRun });
    return () => {
      set(Atom.Interrupt);
    };
  }, [enabled, every, handleRun, set]);
}
