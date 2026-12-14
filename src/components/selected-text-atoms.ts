import { Effect, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Atom } from "effect/reactivity";
import { httpRuntime } from "@/lib/atom-runtime.ts";
import {
  type ProgressToastMessages,
  withProgressToast,
} from "@/lib/atom-toast.ts";
import { uploadToMcLogs } from "@/lib/utils.tsx";

/** mclo.gs answered the upload with an error. */
class McLogsUploadError extends TaggedFailure<
  McLogsUploadError,
  { readonly brand: unique symbol }
>()("McLogsUploadError", {
  message: Schema.String,
}) {}

/**
 * Uploads selected text to mclo.gs and copies the log URL. A toast shows the
 * progress. It keeps running after the context menu closes, and a second
 * upload does not cancel the first.
 */
export const uploadSelectedTextAtom = httpRuntime
  .fn(
    ({
      text,
      copy,
      messages,
    }: {
      readonly text: string;
      readonly copy: (url: string) => void;
      readonly messages: ProgressToastMessages<string>;
    }) =>
      uploadToMcLogs(text).pipe(
        Effect.flatMap((response) =>
          response.success
            ? Effect.succeed(response.url)
            : Effect.fail(
                McLogsUploadError.make({
                  message: `Upload failed: ${response.error}`,
                }),
              ),
        ),
        Effect.tap((url) =>
          Effect.sync(() => {
            copy(url);
          }),
        ),
        withProgressToast(messages),
      ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);
