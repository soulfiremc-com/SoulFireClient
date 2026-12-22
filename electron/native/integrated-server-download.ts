import { TaggedError as TaggedFailure } from "effect/Schema";
import { Schema, Effect, FileSystem, Schedule, Sink, Stream } from "effect";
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
    let validator: string | null = null;
    let retryable = false;
    return yield* Effect.scoped(
      Effect.gen(function* () {
        retryable = false;
        const offset = validator
          ? yield* fs.stat(destinationPath).pipe(
              Effect.map((stat) => Number(stat.size)),
              Effect.orElseSucceed(() => 0),
            )
          : 0;
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (acquired) =>
            Effect.sync(() => {
              acquired.abort();
            }),
        );
        retryable = true;
        const response = yield* Effect.acquireRelease(
          Effect.tryPromise({
            try: (runtimeSignal) =>
              fetchDownload(url, {
                headers:
                  offset && validator
                    ? { Range: `bytes=${offset}-`, "If-Range": validator }
                    : {},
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
        retryable =
          response.status === 408 ||
          response.status === 429 ||
          response.status >= 500;
        if (response.status === 416 && offset) {
          validator = null;
          retryable = true;
        }
        if (!response.ok || response.body === null)
          return yield* DownloadError.make({
            message: `Download failed (HTTP ${response.status}) for ${url}`,
          });
        const resume = response.status === 206;
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(
          response.headers.get("content-range") ?? "",
        );
        const etag = response.headers.get("etag");
        if (
          resume &&
          (!offset ||
            !range ||
            Number(range[1]) !== offset ||
            Number(range[2]) + 1 !== Number(range[3]) ||
            (etag && etag !== validator))
        ) {
          validator = null;
          retryable = true;
          return yield* DownloadError.make({
            message: "Invalid download range",
          });
        }
        validator =
          etag?.startsWith('"') && !response.headers.has("content-encoding")
            ? etag
            : null;
        const totalSize =
          resume && range
            ? Number(range[3])
            : response.headers.has("content-encoding")
              ? 0
              : Number(response.headers.get("content-length") ?? 0);
        let downloaded = resume ? offset : 0;
        retryable = true;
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
            fs.sink(destinationPath, { flag: resume ? "a" : "w" }).pipe(
              Sink.mapError((cause) => {
                retryable = false;
                return IntegratedServerPreparationError.make({ cause });
              }),
            ),
          ),
        );
        if (totalSize && downloaded !== totalSize)
          return yield* DownloadError.make({ message: "Incomplete download" });
        return undefined;
      }),
    ).pipe(
      Effect.retry({
        times: 2,
        schedule: Schedule.exponential("500 millis"),
        while: () => retryable && !signal.aborted,
      }),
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
