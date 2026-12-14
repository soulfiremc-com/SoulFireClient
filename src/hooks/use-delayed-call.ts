import { useAtomSet } from "@effect/atom-react";
import { type Duration, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { useState } from "react";

export interface DelayedCall {
  readonly delay: Duration.Input;
  readonly run: () => void;
}

/**
 * Runs a call after a delay. A new call replaces the waiting one, so this
 * also debounces.
 */
export const makeDelayedCallAtom = () =>
  Atom.fn(({ delay, run }: DelayedCall) =>
    Effect.sleep(delay).pipe(Effect.andThen(Effect.sync(run))),
  );

/**
 * Schedules a call after a delay. A new call replaces the waiting one, and
 * unmounting the component cancels it.
 */
export function useDelayedCall() {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [atom] = useState(makeDelayedCallAtom);
  return useAtomSet(atom);
}
