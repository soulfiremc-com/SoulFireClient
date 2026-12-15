import { RegistryContext, useAtomMount } from "@effect/atom-react";
import { Effect } from "effect";
import { type AsyncResult, type Atom, AtomRegistry } from "effect/reactivity";
import { useCallback, useContext } from "react";

/** Run a mounted action and observe its next settled result in the current fiber. */
export function useAtomAction<A, E, Input>(
  atom: Atom.Writable<AsyncResult.AsyncResult<A, E>, Input>,
) {
  const registry = useContext(RegistryContext);
  useAtomMount(atom);
  return useCallback(
    (input: Input) =>
      Effect.suspend(() => {
        registry.set(atom, input);
        return Effect.exit(
          AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
        );
      }),
    [atom, registry],
  );
}
