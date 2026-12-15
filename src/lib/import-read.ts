import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Result, Schema } from "effect";

/** The browser could not read an import file. */
export class ImportReadError extends TaggedFailure<
  ImportReadError,
  { readonly brand: unique symbol }
>()("ImportReadError", {
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const readFailure = (cause: unknown) =>
  ImportReadError.make({ message: "Could not read the file", cause });

/**
 * Reads an import file as text. Interrupting the read aborts the reader.
 */
export const readImportText = (file: File) =>
  Effect.callback<string, ImportReadError>((resume) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      resume(
        Effect.succeed(typeof reader.result === "string" ? reader.result : ""),
      );
    });
    reader.addEventListener("error", () => {
      resume(Effect.fail(readFailure(reader.error)));
    });
    const started = Result.try({
      try: () => {
        // oxlint-disable-next-line unicorn/prefer-blob-reading-methods -- readAsText honors UTF-16 byte order marks and can be aborted, Blob.text() always decodes UTF-8
        reader.readAsText(file);
      },
      catch: readFailure,
    });
    if (Result.isFailure(started)) resume(Effect.fail(started.failure));
    return Effect.sync(() => {
      reader.abort();
    });
  });
