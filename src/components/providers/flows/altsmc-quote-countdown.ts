import { Clock, Effect, Schedule } from "effect";
import { Atom } from "effect/reactivity";

export const quoteSecondsLeft = (holdsForMs: number) =>
  Math.max(0, Math.ceil(holdsForMs / 1000));

interface QuoteCountdown {
  readonly holdsForMs: number;
  readonly onTick: (seconds: number) => void;
}

/**
 * Reports the seconds a quote still holds, every second until it expires. It
 * reads the clock on each tick, so a throttled background tab stays correct.
 */
export const quoteCountdown = Effect.fn("quoteCountdown")(function* ({
  holdsForMs,
  onTick,
}: QuoteCountdown) {
  const deadline = (yield* Clock.currentTimeMillis) + holdsForMs;
  yield* Clock.currentTimeMillis.pipe(
    Effect.map((now) => quoteSecondsLeft(deadline - now)),
    Effect.tap((seconds) =>
      Effect.sync(() => {
        onTick(seconds);
      }),
    ),
    Effect.repeat({
      schedule: Schedule.spaced("1 second"),
      until: (seconds) => seconds === 0,
    }),
  );
});

/** Runs one quote countdown. A new quote or unmounting stops the old one. */
export const makeQuoteCountdownAtom = () => Atom.fn(quoteCountdown);
