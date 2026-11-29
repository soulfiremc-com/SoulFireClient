import { expect, test } from "bun:test";
import { getPollDelay, MAX_POLL_INTERVAL_MS } from "./polling-interval";

const success = {
  status: "success",
  dataUpdatedAt: 10_000,
  errorUpdatedAt: 0,
  errorUpdateCount: 0,
} as const;

test("a working query polls at its normal interval", () => {
  expect(getPollDelay(3000, success)).toBe(3000);
  expect(getPollDelay(3000, { ...success, status: "pending" })).toBe(3000);
});

function failedAfter(outageMs: number) {
  return getPollDelay(1000, {
    ...success,
    status: "error",
    errorUpdatedAt: success.dataUpdatedAt + outageMs,
  });
}

test("a failing query waits longer the longer the outage lasts", () => {
  expect(failedAfter(200)).toBe(1000);
  expect(failedAfter(4000)).toBe(4000);
  expect(failedAfter(16_000)).toBe(16_000);
  expect(failedAfter(10 * 60_000)).toBe(MAX_POLL_INTERVAL_MS);
});

test("a query that never loaded backs off by its failure count", () => {
  const state = {
    status: "error",
    dataUpdatedAt: 0,
    errorUpdatedAt: 5000,
  } as const;

  expect(getPollDelay(3000, { ...state, errorUpdateCount: 1 })).toBe(3000);
  expect(getPollDelay(3000, { ...state, errorUpdateCount: 4 })).toBe(12_000);
  expect(getPollDelay(3000, { ...state, errorUpdateCount: 50 })).toBe(
    MAX_POLL_INTERVAL_MS,
  );
});

test("recovery returns to the normal interval", () => {
  expect(
    getPollDelay(3000, {
      ...success,
      errorUpdatedAt: 5000,
      errorUpdateCount: 40,
    }),
  ).toBe(3000);
});
