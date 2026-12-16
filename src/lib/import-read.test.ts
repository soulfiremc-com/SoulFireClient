import assert from "node:assert/strict";
import { Effect, Exit, Fiber, Schema } from "effect";
import { effectTest } from "@/tests/effect-test";
import { ImportReadError, readImportText } from "./import-read";
import { callbackSignal } from "./callback-signal";

class TestReader extends EventTarget {
  readonly started = callbackSignal();
  aborted = false;
  result = "";
  error = new Error("unreadable file");

  readAsText() {
    this.started.resolve(undefined);
  }

  abort() {
    this.aborted = true;
  }
}

// Bun has no FileReader. Complete the read explicitly to test interruption without timers.
const useReader = Effect.acquireRelease(
  Effect.sync(() => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "FileReader");
    const reader = new TestReader();
    function Reader() {
      return reader;
    }
    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      value: Reader,
    });
    return { reader, original };
  }),
  ({ original }) =>
    Effect.sync(() => {
      if (original) Object.defineProperty(globalThis, "FileReader", original);
      else Reflect.deleteProperty(globalThis, "FileReader");
    }),
).pipe(Effect.map(({ reader }) => reader));

const read = () => readImportText(new File([], "accounts.txt"));

effectTest(
  "interrupting an import aborts the reader and ignores late results",
  () =>
    Effect.gen(function* () {
      const reader = yield* useReader;
      const fiber = yield* Effect.forkChild(read());
      yield* reader.started.await;
      yield* Fiber.interrupt(fiber);
      assert.equal(reader.aborted, true);
      reader.result = "late";
      reader.dispatchEvent(new Event("load"));
      const exit = yield* Fiber.await(fiber);
      assert.ok(Exit.hasInterrupts(exit));
    }),
);

effectTest("a failed import preserves the file error", () =>
  Effect.gen(function* () {
    const reader = yield* useReader;
    const fiber = yield* Effect.forkChild(read());
    yield* reader.started.await;
    reader.dispatchEvent(new Event("error"));
    const failure = yield* Fiber.join(fiber).pipe(Effect.flip);
    assert.ok(Schema.is(ImportReadError)(failure));
    assert.equal(failure.cause, reader.error);
  }),
);

effectTest("a successful import returns the reader's decoded text", () =>
  Effect.gen(function* () {
    const reader = yield* useReader;
    const fiber = yield* Effect.forkChild(read());
    yield* reader.started.await;
    reader.result = "first\nsecond";
    reader.dispatchEvent(new Event("load"));
    const text = yield* Fiber.join(fiber);
    assert.equal(text, "first\nsecond");
    assert.equal(reader.aborted, false);
  }),
);
