import { TaggedError as TaggedFailure } from "effect/Schema";
import { Schema, Effect, FileSystem, Sink, Stream } from "effect";
import { IntegratedServerPreparationError } from "./integrated-server-process";

export class DownloadError extends TaggedFailure<
  DownloadError,
  { readonly brand: unique symbol }
>()("DownloadError", {
  message: Schema.String,
}) {}

export function downloadToFileEffect(
  url: string,
  destinationPath: string,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
  fetchDownload: typeof fetch = fetch,
): Effect.Effect<
  void,
  DownloadError | IntegratedServerPreparationError,
  FileSystem.FileSystem
> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (acquired) =>
            Effect.sync(() => {
              acquired.abort();
            }),
        );
        const response = yield* Effect.acquireRelease(
          Effect.tryPromise({
            try: (runtimeSignal) =>
              fetchDownload(url, {
                signal: AbortSignal.any([
                  signal,
                  controller.signal,
                  runtimeSignal,
                ]),
              }),
            catch: (cause) => IntegratedServerPreparationError.make({ cause }),
          }),
          ({ body, bodyUsed }) =>
            body && !bodyUsed && !body.locked
              ? Effect.promise(() => body.cancel())
              : Effect.void,
          { interruptible: true },
        );
        if (!response.ok || response.body === null)
          return yield* DownloadError.make({
            message: `Download failed (HTTP ${response.status}) for ${url}`,
          });
        const totalSize = Number(response.headers.get("content-length") ?? 0);
        let downloaded = 0;
        let lastPercent = -1;
        // Interruption cancels the body and closes the file before cleanup removes it.
        const body = response.body;
        yield* Stream.fromReadableStream({
          evaluate: () => body,
          onError: (cause) => IntegratedServerPreparationError.make({ cause }),
        }).pipe(
          Stream.tap((chunk) =>
            Effect.sync(() => {
              downloaded += chunk.length;
              if (totalSize > 0) {
                const percent = Math.floor((downloaded / totalSize) * 100);
                if (percent !== lastPercent) {
                  lastPercent = percent;
                  onProgress(percent);
                }
              }
            }),
          ),
          Stream.run(
            fs
              .sink(destinationPath)
              .pipe(
                Sink.mapError((cause) =>
                  IntegratedServerPreparationError.make({ cause }),
                ),
              ),
          ),
        );
        return undefined;
      }),
    ).pipe(
      Effect.onError(() =>
        fs
          .remove(destinationPath, { force: true })
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning(
                "Could not remove the incomplete download",
                error,
              ),
            ),
          ),
      ),
    );
  });
}
