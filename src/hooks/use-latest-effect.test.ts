import { expect, test } from "bun:test";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { makeLatestEffectAtom } from "./use-latest-effect.ts";

test("a new run or unmounting interrupts the running effect", async () => {
  const registry = AtomRegistry.make();
  const atom = makeLatestEffectAtom();
  const release = registry.mount(atom);
  const events: string[] = [];
  const run = (name: string) =>
    Effect.never.pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          events.push(`${name} interrupted`);
        }),
      ),
    );

  registry.set(atom, run("first"));
  expect(registry.get(atom).waiting).toBe(true);
  registry.set(atom, run("second"));
  await Effect.runPromise(Effect.yieldNow);
  expect(events).toEqual(["first interrupted"]);

  release();
  await Effect.runPromise(Effect.yieldNow);
  expect(events).toEqual(["first interrupted", "second interrupted"]);
});
