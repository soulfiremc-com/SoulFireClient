import { Effect } from "effect";
import type { ExternalCallError } from "./external-call";

/** Extract just the reference from Electron's wrapped error message. */
export const desktopOperationId = (value: unknown) =>
  typeof value === "string"
    ? /Desktop request failed \(([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})\)/u.exec(
        value,
      )?.[1]
    : undefined;

export const logDesktopFailure = (error: ExternalCallError) =>
  Effect.logWarning("Desktop request failed").pipe(
    Effect.annotateLogs({
      operationId: desktopOperationId(error.message) ?? "unavailable",
    }),
  );
