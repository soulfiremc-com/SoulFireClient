import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { use, useState } from "react";

/**
 * Runs one effect at a time. A new run interrupts the running one, and so does
 * unmounting the component.
 */
export const makeLatestEffectAtom = () =>
  Atom.fn((effect: Effect.Effect<void>) => effect);

/**
 * Runs effects for one component through an Effect Atom. `run` interrupts the
 * running effect, `runExit` also gives a promise of its exit, and `isRunning`
 * answers before React renders again.
 */
export function useLatestEffect() {
  return useLatestEffectAtom(makeLatestEffectAtom);
}

export function useLatestEffectAtom<R>(
  makeAtom: () => Atom.AtomResultFn<Effect.Effect<void, never, R>, void>,
) {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [atom] = useState(makeAtom);
  const registry = use(RegistryContext);
  return {
    running: useAtomValue(atom).waiting,
    run: useAtomSet(atom),
    runExit: useAtomSet(atom, { mode: "promiseExit" }),
    isRunning: () => registry.get(atom).waiting,
  };
}
