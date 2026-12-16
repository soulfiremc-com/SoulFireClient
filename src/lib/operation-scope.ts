import { Effect, Semaphore } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { stringifyJson } from "@/lib/json.ts";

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
    Atom.make(Semaphore.make(1)).pipe(Atom.keepAlive),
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
          () =>
            AtomRegistry.getResult(registry, queue(key)).pipe(
              Effect.flatMap((gate) => gate.withPermit(effect)),
            ),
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

/** Account list changes of one instance, keyed by instance ID. */
export const instanceAccountsScope = makeOperationScope();

/** Proxy list changes of one instance, keyed by instance ID. */
export const instanceProxiesScope = makeOperationScope();

/**
 * Inventory and container actions of one bot. Menu actions are keyed by
 * `containerScopeKey`, so a new menu does not wait for the old one. Hotbar
 * changes are bot-wide and use `hotbarScopeKey`.
 */
export const botContainerScope = makeOperationScope();

export const containerScopeKey = (
  instanceId: string,
  botId: string,
  menuId: string | undefined,
) => stringifyJson(["bot-container", instanceId, botId, menuId]);

export const hotbarScopeKey = (instanceId: string, botId: string) =>
  stringifyJson(["bot-hotbar", instanceId, botId]);

/**
 * Writes to one setting, keyed by `settingScopeKey`. Value edits, resets and
 * plugin toggles of the same setting share one queue, so a reset runs after
 * the edits before it.
 */
export const settingScope = makeOperationScope();

export type SettingTarget =
  | { readonly type: "server" }
  | { readonly type: "instance"; readonly instanceId: string }
  | {
      readonly type: "bot";
      readonly instanceId: string;
      readonly botId: string;
    };

export const settingScopeKey = (
  target: SettingTarget,
  namespace: string,
  key: string,
) =>
  stringifyJson([
    "setting",
    ...(target.type === "server"
      ? [target.type]
      : target.type === "instance"
        ? [target.type, target.instanceId]
        : [target.type, target.instanceId, target.botId]),
    namespace,
    key,
  ]);
