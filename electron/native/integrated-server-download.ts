import { TaggedError as TaggedFailure } from "effect/Schema";
import {
  Cause,
  Schema,
  Effect,
  FileSystem,
  Schedule,
  Sink,
  Stream,
} from "effect";
import { IntegratedServerPreparationError } from "./integrated-server-process";

export class DownloadError extends TaggedFailure<
  DownloadError,
  { readonly brand: unique symbol }
>()("DownloadError", {
  message: Schema.String,
}) {}

// Only retain partial files that a later request can validate and that the
// caller checks against release metadata before installing.
interface DownloadCheckpoint {
  checksum: string;
  onRetained: () => void;
}

export const checkpointPaths = (destination: string) => ({
  partial: `${destination}.part`,
  metadata: `${destination}.resume`,
});

const strongTag = (tag: string | null | undefined): tag is string =>
  typeof tag === "string" && /^"[!#-~]{1,512}"$/u.test(tag);

// Bound each wait, not the duration of a download over a slow connection.
const idleTimeout = "60 seconds";
const timedOut = () => DownloadError.make({ message: "Download timed out" });

export function downloadToFileEffect(
  url: string,
  destinationPath: string,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
  fetchDownload: typeof fetch = fetch,
  checkpoint?: DownloadCheckpoint,
): Effect.Effect<
  void,
  DownloadError | IntegratedServerPreparationError,
  FileSystem.FileSystem
> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { partial, metadata } = checkpointPaths(destinationPath);
    const target = checkpoint ? partial : destinationPath;
    const discard = (path: string) =>
      fs
        .remove(path, { force: true })
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not clear the incomplete download", error),
          ),
        );
    let validator: string | null = null;
    if (checkpoint) {
      const [checksum, tag, invalid] = (yield* fs
        .readFileString(metadata)
        .pipe(Effect.orElseSucceed(() => ""))).split("\n");
      if (
        invalid === undefined &&
        checksum === checkpoint.checksum &&
        strongTag(tag)
      )
        validator = tag;
      else {
        yield* discard(metadata);
        yield* discard(partial);
      }
    }
    let retryable = false;
    return yield* Effect.scoped(
      Effect.gen(function* () {
        retryable = false;
        const offset = validator
          ? yield* fs.stat(target).pipe(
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
          }).pipe(
            Effect.timeoutOrElse({ duration: idleTimeout, orElse: timedOut }),
          ),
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
            Number(range[2]) < offset ||
            !Number.isSafeInteger(Number(range[3])) ||
            Number(range[2]) + 1 !== Number(range[3]) ||
            (etag && etag !== validator) ||
            response.headers.has("content-encoding"))
        ) {
          validator = null;
          retryable = true;
          return yield* DownloadError.make({
            message: "Invalid download range",
          });
        }
        const identity = resume ? (etag ?? validator) : etag;
        validator =
          strongTag(identity) && !response.headers.has("content-encoding")
            ? identity
            : null;
        if (checkpoint && !resume) {
          // A full response supersedes old bytes. Never associate them with the new tag.
          retryable = false;
          yield* fs
            .remove(partial, { force: true })
            .pipe(
              Effect.mapError((cause) =>
                IntegratedServerPreparationError.make({ cause }),
              ),
            );
          if (validator) {
            yield* fs
              .writeFileString(metadata, `${checkpoint.checksum}\n${validator}`)
              .pipe(
                Effect.mapError((cause) =>
                  IntegratedServerPreparationError.make({ cause }),
                ),
              );
          } else yield* discard(metadata);
        }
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
          Stream.timeoutOrElse({
            duration: idleTimeout,
            orElse: () => Stream.fail(timedOut()),
          }),
          Stream.tap((chunk) =>
            Effect.sync(() => {
              downloaded += chunk.length;
              if (totalSize > 0) {
                const percent = Math.min(
                  100,
                  Math.floor((downloaded / totalSize) * 100),
                );
                if (percent !== lastPercent) {
                  lastPercent = percent;
                  onProgress(percent);
                }
              }
            }),
          ),
          Stream.run(
            fs.sink(target, { flag: resume ? "a" : "w" }).pipe(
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
      Effect.tap(() =>
        Effect.gen(function* () {
          if (!checkpoint) return;
          retryable = false;
          yield* fs
            .rename(partial, destinationPath)
            .pipe(
              Effect.mapError((cause) =>
                IntegratedServerPreparationError.make({ cause }),
              ),
            );
          yield* discard(metadata);
        }),
      ),
      Effect.onError((cause) =>
        Effect.gen(function* () {
          if (
            checkpoint &&
            validator &&
            retryable &&
            !signal.aborted &&
            !Cause.hasInterrupts(cause)
          ) {
            const retained = yield* fs.stat(partial).pipe(
              Effect.map((stat) => Number(stat.size) > 0),
              Effect.orElseSucceed(() => false),
            );
            if (retained) {
              checkpoint.onRetained();
              return;
            }
          }
          yield* discard(target);
          if (checkpoint) yield* discard(metadata);
        }),
      ),
    );
  });
}
