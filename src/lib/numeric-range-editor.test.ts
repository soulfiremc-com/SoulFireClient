import assert from "node:assert/strict";
import { Cause, Effect } from "effect";
import { NumericRangeEditor } from "./numeric-range-editor";
import type { NumericRange } from "./numeric-setting-value";
import { deferred } from "@/tests/deferred";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";

/** Waits for a save and gives the error it rejected with. */
const rejection = (save: Promise<void>) =>
  Effect.promise(() => save).pipe(
    Effect.sandbox,
    Effect.flip,
    Effect.map(Cause.squash),
  );

/** Waits until every save settles, whether it succeeds or not. */
const settleAll = (saves: readonly Promise<void>[]) =>
  Effect.forEach(saves, (save) => Effect.exit(Effect.promise(() => save)), {
    concurrency: "unbounded",
    discard: true,
  });

const rejected = () =>
  FixtureError.make({ message: "Rejected" }).pipe(Effect.fail, runTestPromise);

effectTest(
  "switching bounds includes the latest local edit while saves are pending",
  () =>
    Effect.gen(function* () {
      const editor = new NumericRangeEditor({ min: 2, max: 5 });
      const held = deferred();
      const writes: NumericRange[] = [];
      const commit = (value: NumericRange) => {
        writes.push(value);
        return held.promise;
      };
      editor.startEdit({ min: 2, max: 5 });
      const first = editor.save("min", 3, commit);
      const latest = editor.save("min", 4, commit);
      editor.startEdit({ min: 2, max: 5 });
      const maximum = editor.save("max", 9, commit);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          held.resolve();
        }).pipe(Effect.andThen(settleAll([first, latest, maximum]))),
      );
      assert.deepEqual(writes, [
        { min: 3, max: 5 },
        { min: 4, max: 5 },
        { min: 4, max: 9 },
      ]);
    }),
);

effectTest(
  "one bound retains its original opposite bound through pending overshoots and corrections",
  () =>
    Effect.gen(function* () {
      const editor = new NumericRangeEditor({ min: 1000, max: 3000 });
      const held = deferred();
      const writes: NumericRange[] = [];
      editor.startEdit({ min: 1000, max: 3000 });
      const pending = [45_000, 4500, 1500].map((value) =>
        editor.save("min", value, (range) => {
          writes.push(range);
          return held.promise;
        }),
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          held.resolve();
        }).pipe(Effect.andThen(settleAll(pending))),
      );
      assert.deepEqual(writes, [
        { min: 45_000, max: 45_000 },
        { min: 4500, max: 4500 },
        { min: 1500, max: 3000 },
      ]);
    }),
);

effectTest(
  "a failed earlier write does not discard a newer pending range",
  () =>
    Effect.gen(function* () {
      const editor = new NumericRangeEditor({ min: 2, max: 5 });
      const firstResponse = deferred<undefined, Error>();
      const nextResponse = deferred();
      editor.startEdit({ min: 2, max: 5 });
      const first = editor.save("min", 3, () => firstResponse.promise);
      const next = editor.save("min", 4, () => nextResponse.promise);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          firstResponse.resolve(undefined);
          nextResponse.resolve();
        }).pipe(Effect.andThen(settleAll([first, next]))),
      );
      let final: NumericRange | undefined;
      firstResponse.reject(new Error("Rejected"));
      yield* rejection(first);
      editor.startEdit({ min: 2, max: 5 });
      yield* Effect.promise(() =>
        editor.save("max", 9, (range) => {
          final = range;
        }),
      );
      assert.deepEqual(final, { min: 4, max: 9 });
    }),
);

effectTest(
  "after rejected writes settle a new edit starts from the stored range",
  () =>
    Effect.gen(function* () {
      const editor = new NumericRangeEditor({ min: 2, max: 5 });
      editor.startEdit({ min: 2, max: 5 });
      yield* rejection(editor.save("min", 4, rejected));
      let final: NumericRange | undefined;
      editor.startEdit({ min: 2, max: 5 });
      yield* Effect.promise(() =>
        editor.save("max", 9, (range) => {
          final = range;
        }),
      );
      assert.deepEqual(final, { min: 2, max: 9 });
    }),
);

effectTest(
  "a write that fails while the other bound is edited is not sent again",
  () =>
    Effect.gen(function* () {
      const editor = new NumericRangeEditor({ min: 2, max: 5 });
      const minimumResponse = deferred<undefined, Error>();
      editor.startEdit({ min: 2, max: 5 });
      const minimum = editor.save("min", 3, () => minimumResponse.promise);
      // The user moves to the maximum while the minimum is still saving.
      editor.startEdit({ min: 2, max: 5 });
      minimumResponse.reject(new Error("Rejected"));
      yield* rejection(minimum);
      let final: NumericRange | undefined;
      yield* Effect.promise(() =>
        editor.save("max", 9, (range) => {
          final = range;
        }),
      );
      assert.deepEqual(final, { min: 2, max: 9 });
    }),
);

effectTest("a later edit starts from the last confirmed write", () =>
  Effect.gen(function* () {
    const editor = new NumericRangeEditor({ min: 2, max: 5 });
    editor.startEdit({ min: 2, max: 5 });
    yield* Effect.promise(() => editor.save("min", 3, () => undefined));
    const latest = deferred<undefined, Error>();
    const pending = editor.save("max", 7, () => latest.promise);
    editor.startEdit({ min: 2, max: 5 });
    const writes: NumericRange[] = [];
    yield* rejection(
      editor.save("min", 4, (range) => {
        writes.push(range);
        return rejected();
      }),
    );
    latest.reject(new Error("Rejected"));
    yield* rejection(pending);
    yield* Effect.promise(() =>
      editor.save("max", 8, (range) => {
        writes.push(range);
      }),
    );
    assert.deepEqual(writes, [
      { min: 4, max: 7 },
      { min: 3, max: 8 },
    ]);
  }),
);
