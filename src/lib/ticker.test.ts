import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { jest } from "bun:test";
import { subscribeToTicker } from "./ticker.ts";

// Fake time makes each wait cover an exact number of intervals.
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

const delay = (ms: number) => {
  jest.advanceTimersByTime(ms);
};

test("subscribers on one interval all tick until they unsubscribe", () => {
  let first = 0;
  let second = 0;
  const stopFirst = subscribeToTicker(10, () => {
    first++;
  });
  const stopSecond = subscribeToTicker(10, () => {
    second++;
  });
  try {
    delay(35);
    assert.ok(first > 0);
    assert.ok(second > 0);

    stopFirst();
    const firstAfterStop = first;
    const secondBefore = second;
    delay(35);
    assert.equal(first, firstAfterStop);
    assert.ok(second > secondBefore);

    stopSecond();
    const secondAfterStop = second;
    delay(35);
    assert.equal(second, secondAfterStop);
  } finally {
    stopFirst();
    stopSecond();
  }
});

test("the same listener subscribed twice ticks twice and unsubscribes separately", () => {
  let ticks = 0;
  const listener = () => {
    ticks++;
  };
  const stopA = subscribeToTicker(15, listener);
  const stopB = subscribeToTicker(15, listener);
  try {
    delay(20);
    assert.equal(ticks % 2, 0);
    assert.ok(ticks >= 2);
    stopA();
    const before = ticks;
    delay(20);
    assert.ok(ticks > before);
  } finally {
    stopA();
    stopB();
  }
});

test("a timer restarts after every subscriber left", () => {
  const stop = subscribeToTicker(10, () => {});
  stop();
  let ticks = 0;
  const restart = subscribeToTicker(10, () => {
    ticks++;
  });
  try {
    delay(35);
    assert.ok(ticks > 0);
  } finally {
    restart();
  }
});
