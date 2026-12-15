import assert from "node:assert/strict";
import { Cause, Effect, Exit, Scope } from "effect";
import { runQueryEffect } from "./effect-query.ts";
import { effectTest } from "@/tests/effect-test";

// Gives the error that a Promise from the code under test rejects with.
const rejection = <A>(run: () => Promise<A>) =>
  Effect.promise(run).pipe(
    Effect.sandbox,
    Effect.flip,
    Effect.map(Cause.squash),
  );

effectTest("a query Effect resolves the queryFn Promise with its value", () =>
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const value = yield* Effect.promise(() =>
      runQueryEffect(Effect.succeed(42), signal),
    );
    assert.equal(value, 42);
  }),
);

effectTest(
  "a failed query Effect rejects the queryFn Promise with its error",
  () =>
    Effect.gen(function* () {
      const error = new Error("unreachable server");
      const signal = yield* Effect.abortSignal;
      const rejected = yield* rejection(() =>
        runQueryEffect(Effect.fail(error), signal),
      );
      assert.equal(rejected, error);
    }),
);

effectTest("a cancelled query interrupts its Effect", () =>
  Effect.gen(function* () {
    // Closing the scope aborts the signal, as when a query is cancelled.
    const scope = yield* Scope.make();
    const signal = yield* Effect.abortSignal.pipe(Scope.provide(scope));
    let interrupted = false;
    const result = runQueryEffect(
      Effect.never.pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            interrupted = true;
          }),
        ),
      ),
      signal,
    );
    yield* Scope.close(scope, Exit.void);
    yield* rejection(() => result);
    assert.equal(interrupted, true);
  }),
);
