import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, type PlatformError, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { MainProcessCallError } from "./integrated-server-process";

/** The program failed. The message matches the one Node's `execFile` gives. */
class ExecFileError extends TaggedFailure<
  ExecFileError,
  { readonly brand: unique symbol }
>()("ExecFileError", {
  message: Schema.String,
}) {}

export interface ExecFileOptions {
  /** Stops the program with `killSignal` after this time. */
  readonly timeoutMs: number;
  /** The most bytes stdout or stderr may write. */
  readonly maxBuffer?: number | undefined;
  readonly killSignal?: ChildProcess.Signal | undefined;
  readonly windowsHide?: boolean | undefined;
}

/**
 * Runs a program to completion and gives its output as text, like Node's
 * `execFile`. It fails with the error `execFile` would give: the spawn error,
 * a maxBuffer error, or `Command failed` with stderr when the program exits
 * with another code than 0 or is stopped by a signal.
 */
export const execFile = Effect.fn("execFile")(
  function* (file: string, args: readonly string[], options: ExecFileOptions) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const killSignal = options.killSignal ?? "SIGTERM";
    const maxBuffer = options.maxBuffer ?? 1024 * 1024;
    const handle = yield* spawner.spawn(
      ChildProcess.make(file, args, {
        detached: false,
        killSignal,
        ...(options.windowsHide !== undefined && {
          windowsHide: options.windowsHide,
        }),
      }),
    );
    const collect = (
      stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>,
      name: "stdout" | "stderr",
    ) =>
      Effect.gen(function* () {
        const chunks: Uint8Array[] = [];
        let length = 0;
        yield* Stream.runForEach(stream, (chunk) => {
          length += chunk.length;
          if (length > maxBuffer)
            return Effect.fail(
              ExecFileError.make({
                message: `${name} maxBuffer length exceeded`,
              }),
            );
          chunks.push(chunk);
          return Effect.void;
        });
        return Buffer.concat(chunks).toString("utf8");
      });
    // After the timeout the program is stopped, and its output and exit
    // status are still collected.
    const stopAfterTimeout = Effect.sleep(options.timeoutMs).pipe(
      Effect.andThen(
        handle
          .kill({ killSignal })
          .pipe(
            Effect.catch(() =>
              Effect.logDebug(
                "The command stopped before its timeout signal was delivered",
              ),
            ),
          ),
      ),
      Effect.andThen(Effect.never),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [
        collect(handle.stdout, "stdout"),
        collect(handle.stderr, "stderr"),
        handle.exitStatus,
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.raceFirst(stopAfterTimeout));
    if (status._tag === "Exited" && status.code === 0)
      return { stdout, stderr };
    return yield* ExecFileError.make({
      message: `Command failed: ${[file, ...args].join(" ")}\n${stderr}`,
    });
  },
  Effect.mapError((cause) => MainProcessCallError.make({ cause })),
  Effect.scoped,
);
