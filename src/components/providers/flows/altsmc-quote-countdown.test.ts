import { expect } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { effectTest } from "@/tests/effect-test";
import { quoteCountdown } from "./altsmc-quote-countdown.ts";

effectTest(
  "the quote countdown ticks each second and stops at zero",
  () =>
    Effect.gen(function* () {
      const ticks: number[] = [];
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
      expect(ticks).toEqual([3, 2, 1, 0]);
    }),
  { testServices: true },
);
