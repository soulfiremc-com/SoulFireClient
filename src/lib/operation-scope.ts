import { Effect, Semaphore } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";

export interface OperationScope {
  /** Whether an operation with this key is queued or running. */
  readonly pending: (key: string) => Atom.Atom<boolean>;
  /**
   * Runs an effect after the earlier operations with the same key, in the
   * order they started. It counts as pending while it waits and runs.
   */
  readonly run: (
    key: string,
  ) => <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R | AtomRegistry.AtomRegistry>;
}

/**
 * A queue per key for actions on the Effect Atom runtime, like a TanStack
 * Query mutation scope. Each registry keeps its own queues and counts.
 */
export const makeOperationScope = (): OperationScope => {
  const queue = Atom.family((_key: string) =>
    Atom.make(() => Semaphore.makeUnsafe(1)).pipe(Atom.keepAlive),
  );
  const count = Atom.family((_key: string) =>
    Atom.make(0).pipe(Atom.keepAlive),
  );
  const pending = Atom.family((key: string) =>
    Atom.make((get) => get(count(key)) > 0),
  );
  const run =
    (key: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const counter = count(key);
        return yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            registry.update(counter, (n) => n + 1);
          }),
          () => Semaphore.withPermit(registry.get(queue(key)))(effect),
          () =>
            Effect.sync(() => {
              registry.update(counter, (n) => n - 1);
            }),
        );
      });
  return { pending, run };
};

/** Bot state changes of one instance, keyed by instance ID. */
export const botStateScope = makeOperationScope();

/** Activation changes of one script, keyed by `scriptStateKey`. */
export const scriptStateScope = makeOperationScope();

export const scriptStateKey = (instanceId: string, scriptId: string) =>
  `${instanceId}/${scriptId}`;
