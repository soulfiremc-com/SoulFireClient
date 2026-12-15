import assert from "node:assert/strict";
import { Effect, Option } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { makeCatalogAtom } from "./provider-catalog-atoms.ts";
import { effectTest } from "@/tests/effect-test";

// The registry runs the catalog load on Effect's scheduler.
const settle = Effect.yieldNow;

effectTest(
  "a written catalog clears a failed load, and a refresh loads it again",
  () =>
    Effect.gen(function* () {
      let loads = 0;
      const atom = makeCatalogAtom(
        Effect.suspend(() =>
          ++loads === 1
            ? Effect.fail("offline")
            : Effect.succeed(`load ${loads}`),
        ),
      );
      const registry = AtomRegistry.make();
      yield* Effect.acquireRelease(
        Effect.sync(() => registry.mount(atom)),
        (unmount) => Effect.sync(unmount),
      );
      yield* settle;
      assert.equal(AsyncResult.isFailure(registry.get(atom)), true);
      registry.set(atom, "connected");
      assert.equal(
        registry.get(atom).pipe(AsyncResult.value, Option.getOrNull),
        "connected",
      );
      registry.refresh(atom);
      yield* settle;
      assert.equal(
        registry.get(atom).pipe(AsyncResult.value, Option.getOrNull),
        "load 2",
      );
    }),
);

effectTest("closing the flow interrupts a catalog request", () =>
  Effect.gen(function* () {
    let interrupted = false;
    const atom = makeCatalogAtom(
      Effect.never.pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            interrupted = true;
          }),
        ),
      ),
    );
    const registry = AtomRegistry.make();
    const unmount = registry.mount(atom);
    yield* settle;
    assert.equal(interrupted, false);
    unmount();
    yield* settle;
    assert.equal(interrupted, true);
  }),
);
