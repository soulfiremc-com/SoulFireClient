import { Effect } from "effect";
import { forkApp } from "@/lib/runtime.ts";

interface Ticker {
  timer: AbortController;
  listeners: Set<() => void>;
}

const tickers = new Map<number, Ticker>();

/**
 * Calls the listener every `intervalMs`. Listeners with the same interval
 * share one timer, so many relative times on a page do not each start one.
 */
export function subscribeToTicker(intervalMs: number, listener: () => void) {
  let ticker = tickers.get(intervalMs);
  if (ticker === undefined) {
    const listeners = new Set<() => void>();
    const timer = new AbortController();
    forkApp(
      Effect.sleep(intervalMs).pipe(
        Effect.andThen(
          Effect.sync(() => {
            for (const notify of listeners) notify();
          }),
        ),
        Effect.forever,
      ),
      { signal: timer.signal },
    );
    ticker = { listeners, timer };
    tickers.set(intervalMs, ticker);
  }
  // A Set ignores duplicates, so wrap the listener to count each subscription.
  const subscription = () => {
    listener();
  };
  ticker.listeners.add(subscription);
  const current = ticker;
  return () => {
    current.listeners.delete(subscription);
    if (current.listeners.size === 0 && tickers.get(intervalMs) === current) {
      current.timer.abort();
      tickers.delete(intervalMs);
    }
  };
}
