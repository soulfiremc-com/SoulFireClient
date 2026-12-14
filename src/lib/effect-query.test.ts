import assert from "node:assert/strict";
import { test } from "bun:test";
import { Effect } from "effect";
import { runQueryEffect } from "./effect-query.ts";

test("a query Effect resolves the queryFn Promise with its value", async () => {
  assert.equal(
    await runQueryEffect(Effect.succeed(42), new AbortController().signal),
    42,
  );
});

test("a failed query Effect rejects the queryFn Promise with its error", async () => {
  const error = new Error("unreachable server");
  await assert.rejects(
    runQueryEffect(Effect.fail(error), new AbortController().signal),
    (rejected) => rejected === error,
  );
});

test("a cancelled query interrupts its Effect", async () => {
  const controller = new AbortController();
  let interrupted = false;
  const result = runQueryEffect(
    Effect.never.pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          interrupted = true;
        }),
      ),
    ),
    controller.signal,
  );
  controller.abort();
  await assert.rejects(result);
  assert.equal(interrupted, true);
});
