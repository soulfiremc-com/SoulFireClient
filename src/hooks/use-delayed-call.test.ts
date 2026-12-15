import { expect, test } from "bun:test";
import { AtomRegistry } from "effect/reactivity";
import { makeDelayedCallAtom } from "./use-delayed-call.ts";
import { Effect } from "effect";

const wait = (ms: number) => Effect.runPromise(Effect.sleep(ms));

test("a new call replaces the waiting one", async () => {
  const registry = AtomRegistry.make();
  const atom = makeDelayedCallAtom();
  const release = registry.mount(atom);
  const calls: string[] = [];

  registry.set(atom, { delay: 20, run: () => calls.push("first") });
  registry.set(atom, { delay: 20, run: () => calls.push("second") });
  await wait(50);
  expect(calls).toEqual(["second"]);

  registry.set(atom, { delay: 20, run: () => calls.push("cancelled") });
  release();
  await wait(50);
  expect(calls).toEqual(["second"]);
});
