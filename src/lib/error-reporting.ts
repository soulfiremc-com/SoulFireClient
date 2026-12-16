import { desktopOperationId } from "./desktop-report";
import { Predicate } from "effect";
import { Code, ConnectError } from "@connectrpc/connect";
import { CancelledError } from "@tanstack/react-query";
import type { CaptureResult } from "posthog-js";
import { isBotNotReadyError } from "@/lib/bot-availability";
import {
  getConnectionErrorKind,
  isNetworkFailureMessage,
  isRpcTimeout,
} from "@/lib/connection-errors";

// Codes that describe server or session state, not a client defect.
const EXPECTED_CONNECT_CODES = new Set([
  Code.Canceled,
  Code.Unavailable,
  Code.DeadlineExceeded,
  Code.Unauthenticated,
  Code.PermissionDenied,
  Code.NotFound,
  Code.FailedPrecondition,
]);

const EXPECTED_CONNECT_MESSAGE =
  /^\[(canceled|unavailable|deadline_exceeded|unauthenticated|permission_denied|not_found|failed_precondition)\]/u;

/**
 * Errors that come from cancelled work, an unreachable server, or a rejected
 * session. The UI handles them, so they are not reported as exceptions.
 */
export function isExpectedError(error: unknown): boolean {
  if (error instanceof TypeError) return isNetworkFailureMessage(error.message);
  if (error instanceof CancelledError) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof ConnectError) {
    return (
      EXPECTED_CONNECT_CODES.has(error.code) ||
      getConnectionErrorKind(error) === "connection" ||
      isBotNotReadyError(error)
    );
  }
  return false;
}

// React reports a render error that it recovered from as error #520. The
// exception list then holds the original error as the next entry.
const REACT_RECOVERED_RENDER =
  /Minified React error #520;|error during concurrent rendering but React was able to recover/u;

function isRecoveredRenderWrapper({ value }: ExceptionEntry) {
  return typeof value === "string" && REACT_RECOVERED_RENDER.test(value);
}

interface ExceptionEntry {
  stacktrace?: unknown;
  type?: unknown;
  value?: unknown;
}

function isExpectedExceptionEntry({ type, value }: ExceptionEntry) {
  if (typeof value !== "string") return false;
  if (value === "CancelledError") return true;
  // Browsers report this when observers resize layout in the same frame. It is
  // harmless and mostly comes from React Flow measuring nodes.
  if (value.startsWith("ResizeObserver loop")) return true;
  if (type === "AbortError") return true;
  // The fetch failure that a ConnectError wraps can appear as its cause.
  if (type === "TypeError") return isNetworkFailureMessage(value);
  if (type !== "ConnectError") return false;
  return (
    EXPECTED_CONNECT_MESSAGE.test(value) ||
    (value.startsWith("[internal] ") &&
      isRpcTimeout(value.slice("[internal] ".length))) ||
    (value.startsWith("[unknown] ") &&
      isNetworkFailureMessage(value.slice("[unknown] ".length)))
  );
}

/**
 * PostHog `before_send` hook. It drops exception events that only contain
 * expected errors, including unhandled rejections that PostHog captures on its own.
 */
export function filterExpectedExceptions(
  event: CaptureResult | null,
): CaptureResult | null {
  if (event?.event !== "$exception") return event;
  const list: unknown = event.properties["$exception_list"];
  if (!Array.isArray(list)) return event;
  const entries = list.filter(
    (entry): entry is ExceptionEntry =>
      typeof entry === "object" && entry !== null,
  );
  if (entries.length !== list.length) return event;
  // A recovered render is expected when the error that caused it is.
  const causes = entries.filter((entry) => !isRecoveredRenderWrapper(entry));
  if (
    causes.length > 0 &&
    causes.every((entry) => isExpectedExceptionEntry(entry))
  ) {
    return null;
  }
  return event;
}

const knownTypes = new Set([
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "ConnectError",
  "Error",
]);

/** Keep source map coordinates without filenames, source text, or frame variables. */
function safeFrames(stack: unknown) {
  if (!Predicate.hasProperty(stack, "frames") || !Array.isArray(stack.frames))
    return [];
  return stack.frames.flatMap((frame: unknown) => {
    if (
      !Predicate.hasProperty(frame, "chunk_id") ||
      typeof frame.chunk_id !== "string" ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(frame.chunk_id) ||
      !Predicate.hasProperty(frame, "lineno") ||
      typeof frame.lineno !== "number" ||
      !Predicate.hasProperty(frame, "colno") ||
      typeof frame.colno !== "number"
    )
      return [];
    return [
      {
        platform: "web:javascript",
        chunk_id: frame.chunk_id,
        lineno: frame.lineno,
        colno: frame.colno,
      },
    ];
  });
}

/** Keep routing and release metadata. Drop arbitrary exception values, nested causes, raw stacks, URLs and person updates. */
export function prepareReport(
  input: CaptureResult | null,
): CaptureResult | null {
  const event = filterExpectedExceptions(input);
  if (event?.event !== "$exception") return event;
  const list: unknown = event.properties["$exception_list"];
  const entries = Array.isArray(list)
    ? list.filter(
        (entry): entry is ExceptionEntry =>
          typeof entry === "object" && entry !== null,
      )
    : [];
  const properties: Record<string, unknown> = {};
  for (const key of [
    "token",
    "distinct_id",
    "$session_id",
    "$window_id",
    "$lib",
    "$lib_version",
    "app_version",
    "app_environment",
    "$process_person_profile",
    "$cookieless_mode",
  ]) {
    const value: unknown = event.properties[key];
    if (typeof value === "boolean" || typeof value === "string")
      properties[key] = value;
  }
  // PostHog uses these fields to route anonymous events after consent is declined.
  if (
    properties["$cookieless_mode"] === true &&
    properties["distinct_id"] === "$posthog_cookieless"
  ) {
    for (const key of ["$host", "$raw_user_agent"]) {
      const value: unknown = event.properties[key];
      if (typeof value === "string") properties[key] = value;
    }
  }
  properties["$exception_list"] = (entries.length > 0 ? entries : [{}]).map(
    ({ type, value, stacktrace }: ExceptionEntry) => {
      const id = desktopOperationId(value);
      const frames = safeFrames(stacktrace);
      if (id) properties["operation_id"] = id;
      return {
        type: typeof type === "string" && knownTypes.has(type) ? type : "Error",
        stacktrace: frames.length > 0 ? { type: "raw", frames } : undefined,
        value: id ? "Desktop request failed" : "Renderer exception",
      };
    },
  );
  return {
    event: event.event,
    uuid: event.uuid,
    ...(event.timestamp && { timestamp: event.timestamp }),
    properties,
  };
}
