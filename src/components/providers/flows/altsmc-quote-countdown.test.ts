import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { quoteCountdown } from "./altsmc-quote-countdown.ts";

test("the quote countdown ticks each second and stops at zero", async () => {
  const ticks: number[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        quoteCountdown({
          holdsForMs: 2500,
          onTick: (seconds) => {
            ticks.push(seconds);
          },
        }),
      );
      yield* TestClock.adjust("1 second");
      expect(ticks).toEqual([3, 2]);
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(ticks).toEqual([3, 2, 1, 0]);
});
