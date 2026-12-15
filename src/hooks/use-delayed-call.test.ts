import { expect } from "bun:test";
import { AtomRegistry } from "effect/reactivity";
import { makeDelayedCallAtom } from "./use-delayed-call.ts";
import { Effect } from "effect";
import { effectTest } from "@/tests/effect-test";

effectTest("a new call replaces the waiting one", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    const atom = makeDelayedCallAtom();
    const release = registry.mount(atom);
    const calls: string[] = [];

    registry.set(atom, { delay: 20, run: () => calls.push("first") });
    registry.set(atom, { delay: 20, run: () => calls.push("second") });
    yield* Effect.sleep(50);
    expect(calls).toEqual(["second"]);

    registry.set(atom, { delay: 20, run: () => calls.push("cancelled") });
    release();
    yield* Effect.sleep(50);
    expect(calls).toEqual(["second"]);
  }),
);
