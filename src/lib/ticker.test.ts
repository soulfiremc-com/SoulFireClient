import assert from "node:assert/strict";
import { Effect } from "effect";
import { subscribeToTicker } from "./ticker.ts";
import { effectTest } from "@/tests/effect-test";

// The ticker runs on the app runtime's clock, so the tests wait in real time.
const delay = (ms: number) => Effect.sleep(ms);

/** Subscribes for the rest of the test. The returned function stops early. */
const subscribe = (intervalMs: number, listener: () => void) =>
  Effect.acquireRelease(
    Effect.sync(() => subscribeToTicker(intervalMs, listener)),
    (stop) => Effect.sync(stop),
  );

effectTest("subscribers on one interval all tick until they unsubscribe", () =>
  Effect.gen(function* () {
    let first = 0;
    let second = 0;
    const stopFirst = yield* subscribe(10, () => {
      first++;
    });
    const stopSecond = yield* subscribe(10, () => {
      second++;
    });
    yield* delay(35);
    assert.ok(first > 0);
    assert.ok(second > 0);

    stopFirst();
    const firstAfterStop = first;
    const secondBefore = second;
    yield* delay(35);
    assert.equal(first, firstAfterStop);
    assert.ok(second > secondBefore);

    stopSecond();
    const secondAfterStop = second;
    yield* delay(35);
    assert.equal(second, secondAfterStop);
  }),
);

effectTest(
  "the same listener subscribed twice ticks twice and unsubscribes separately",
  () =>
    Effect.gen(function* () {
      let ticks = 0;
      const listener = () => {
        ticks++;
      };
      const stopA = yield* subscribe(15, listener);
      yield* subscribe(15, listener);
      yield* delay(25);
      assert.equal(ticks % 2, 0);
      assert.ok(ticks >= 2);
      stopA();
      const before = ticks;
      yield* delay(25);
      assert.ok(ticks > before);
    }),
);

effectTest("a timer restarts after every subscriber left", () =>
  Effect.gen(function* () {
    const stop = subscribeToTicker(10, () => {});
    stop();
    let ticks = 0;
    yield* subscribe(10, () => {
      ticks++;
    });
    yield* delay(35);
    assert.ok(ticks > 0);
  }),
);
