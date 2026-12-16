import assert from "node:assert/strict";
import { test } from "node:test";
import { Code, ConnectError } from "@connectrpc/connect";
import { CancelledError } from "@tanstack/react-query";
import type { CaptureResult } from "posthog-js";
import {
  filterExpectedExceptions,
  isExpectedError,
  prepareReport,
} from "./error-reporting";

const REACT_520 =
  "Minified React error #520; visit https://react.dev/errors/520 for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";

function exceptionEvent(...entries: { type: string; value: string }[]) {
  return {
    uuid: "event",
    event: "$exception",
    properties: { $exception_list: entries },
  } as CaptureResult;
}

test("cancellations, connection loss, and rejected sessions are expected", () => {
  for (const error of [
    new CancelledError(),
    new ConnectError("TimeoutException", Code.Internal),
    new TypeError("Failed to fetch"),
    new DOMException("Aborted", "AbortError"),
    ConnectError.from(new TypeError("Failed to fetch")),
    new ConnectError("signal is aborted without reason", Code.Canceled),
    new ConnectError("Server stopped", Code.Unavailable),
    new ConnectError("User not found or invalid token", Code.Unauthenticated),
    new ConnectError("Bot 'a' is not online", Code.FailedPrecondition),
    new ConnectError("Missing", Code.NotFound),
    new ConnectError(
      'Cannot invoke "ClientLevel.registryAccess()" because "level" is null',
      Code.Internal,
    ),
  ]) {
    assert.equal(isExpectedError(error), true, String(error));
  }
});

test("defects and server faults are still reported", () => {
  for (const error of [
    new Error("Render failed"),
    ConnectError.from(
      new TypeError("Failed to fetch configuration from cache"),
    ),
    new TypeError("Cannot read properties of undefined"),
    new ConnectError("level is null", Code.Internal),
    new ConnectError("Invalid settings", Code.InvalidArgument),
    new ConnectError("Something broke", Code.Unknown),
  ]) {
    assert.equal(isExpectedError(error), false, String(error));
  }
});

test("before_send drops events that only contain expected errors", () => {
  for (const event of [
    exceptionEvent({
      type: "ConnectError",
      value: "[unknown] Failed to fetch",
    }),
    exceptionEvent(
      { type: "ConnectError", value: "[unknown] Failed to fetch" },
      { type: "TypeError", value: "Failed to fetch" },
    ),
    exceptionEvent({ type: "Error", value: "CancelledError" }),
    exceptionEvent({
      type: "ConnectError",
      value: "[internal] TimeoutException",
    }),
    exceptionEvent({
      type: "ConnectError",
      value: "[canceled] signal is aborted without reason",
    }),
    exceptionEvent({
      type: "ConnectError",
      value: "[failed_precondition] Bot 'a' is not online",
    }),
    exceptionEvent({
      type: "ConnectError",
      value: "[unauthenticated] User not found or invalid token",
    }),
    exceptionEvent({
      type: "Error",
      value: "ResizeObserver loop completed with undelivered notifications.",
    }),
    exceptionEvent({
      type: "Error",
      value: "ResizeObserver loop limit exceeded",
    }),
    exceptionEvent(
      { type: "Error", value: REACT_520 },
      { type: "ConnectError", value: "[unknown] Failed to fetch" },
      { type: "TypeError", value: "Failed to fetch" },
    ),
  ]) {
    assert.equal(filterExpectedExceptions(event), null);
  }
});

test("before_send keeps real exceptions and other events", () => {
  for (const event of [
    exceptionEvent({ type: "Error", value: "Render failed" }),
    exceptionEvent({
      type: "TypeError",
      value: "Failed to fetch settings from cache",
    }),
    exceptionEvent(
      { type: "ConnectError", value: "[internal] TimeoutException" },
      { type: "TypeError", value: "Invalid settings" },
    ),
    exceptionEvent({ type: "ConnectError", value: "[internal] level is null" }),
    exceptionEvent({ type: "ConnectError", value: "[unknown] Unexpected" }),
    exceptionEvent({ type: "Error", value: REACT_520 }),
    exceptionEvent(
      { type: "Error", value: REACT_520 },
      { type: "TypeError", value: "x is undefined" },
    ),
    exceptionEvent(
      { type: "ConnectError", value: "[unknown] Failed to fetch" },
      { type: "TypeError", value: "x is undefined" },
    ),
    { uuid: "page", event: "$pageview", properties: {} } as CaptureResult,
  ]) {
    assert.equal(filterExpectedExceptions(event), event);
  }
});

test("exception reports retain only the IPC reference and approved properties", () => {
  const event = exceptionEvent({
    type: "TypeError",
    value:
      "private-marker Desktop request failed (bcbb1261-f200-4d90-bfab-b92f2fe3a92b)",
  });
  event.properties["$current_url"] =
    "https://example.invalid/?key=private-marker";
  event.properties["cause"] = {
    headers: { authorization: "private-marker" },
    stack: "private-marker",
  };
  event.properties["app_version"] = "1.2.3";
  event.$set = { name: "private-marker" };
  assert.deepEqual(prepareReport(event), {
    uuid: "event",
    event: "$exception",
    properties: {
      app_version: "1.2.3",
      operation_id: "bcbb1261-f200-4d90-bfab-b92f2fe3a92b",
      $exception_list: [
        {
          type: "TypeError",
          value: "Desktop request failed",
          stacktrace: undefined,
        },
      ],
    },
  });
  assert.equal(
    prepareReport(
      exceptionEvent({ type: "AbortError", value: "private-marker" }),
    ),
    null,
  );
});

test("exception source map frames contain only coordinates", () => {
  const hint = {
    chunk_id: "bcbb1261-f200-4d90-bfab-b92f2fe3a92b",
    lineno: 41,
    colno: 2,
  };
  const event = exceptionEvent();
  event.properties["$exception_list"] = [
    {
      type: "TypeError",
      value: "private-marker",
      stacktrace: {
        frames: [
          {
            ...hint,
            filename: "private-marker",
            vars: { password: "private-marker" },
          },
          { ...hint, chunk_id: "private-marker" },
        ],
      },
    },
  ];
  assert.deepEqual(prepareReport(event)?.properties["$exception_list"], [
    {
      type: "TypeError",
      value: "Renderer exception",
      stacktrace: {
        type: "raw",
        frames: [{ ...hint, platform: "web:javascript" }],
      },
    },
  ]);
});

test("anonymous exception routing metadata is only retained in cookieless mode", () => {
  const event = exceptionEvent({ type: "Error", value: "private-marker" });
  Object.assign(event.properties, {
    $host: "app.example.invalid",
    $raw_user_agent: "Browser/1",
    $cookieless_mode: true,
    distinct_id: "$posthog_cookieless",
    $current_url: "https://app.example.invalid/?secret",
  });
  const anonymous = prepareReport(event)?.properties;
  assert.equal(anonymous?.["$host"], "app.example.invalid");
  assert.equal(anonymous["$raw_user_agent"], "Browser/1");
  assert.equal(anonymous["$current_url"], undefined);
  event.properties["distinct_id"] = "user";
  assert.equal(prepareReport(event)?.properties["$raw_user_agent"], undefined);
  event.properties["distinct_id"] = "$posthog_cookieless";
  event.properties["$cookieless_mode"] = false;
  assert.equal(prepareReport(event)?.properties["$host"], undefined);
});
