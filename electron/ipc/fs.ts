import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { watch } from "chokidar";
import { Cause, Effect, Exit, Fiber, Queue, Scope } from "effect";
import {
  attemptMainProcessCall as attempt,
  MainProcessCallError,
  runMainProcessEffect,
} from "../native/integrated-server-process";
import type { PathAccess } from "../native/path-access";
import {
  FsUnwatchArgs,
  FsWatchArgs,
  MkdirArgs,
  StringArg,
  WriteTextFileArgs,
} from "./args";
import type { HandleIpc } from "./handle";

interface FsWatchRegistration {
  ownerContentsId: number;
  /** Delivers changes. Interrupting it closes the watcher. */
  fiber: Fiber.Fiber<void>;
}

const WATCH_EVENTS = [
  "add",
  "addDir",
  "change",
  "unlink",
  "unlinkDir",
] as const;

/**
 * File access for the renderer. Every path goes through `pathAccess`, so the
 * renderer reaches only the profile directory and files the user picked.
 */
export function createFsIpc(
  pathAccess: PathAccess,
  send: (channel: string, payload: unknown) => void,
) {
  const watchers = new Map<number, FsWatchRegistration>();
  let nextWatchId = 1;

  // Removes the watch at once, so it is stopped only once.
  const takeWatch = (watchId: number) => {
    const registration = watchers.get(watchId);
    if (registration !== undefined) watchers.delete(watchId);
    return registration;
  };

  const stopWatches = (registrations: FsWatchRegistration[]) =>
    runMainProcessEffect(
      Effect.forEach(registrations, ({ fiber }) => Fiber.interrupt(fiber), {
        concurrency: "unbounded",
        discard: true,
      }),
    );

  /**
   * Starts a chokidar watcher in its own scope and a fiber that sends its
   * changes, batched by `delayMs`. The watcher closes when the fiber ends.
   */
  const startWatch = Effect.fn("startWatch")(function* (
    watchId: number,
    ownerContentsId: number,
    targetPath: string,
    options: { delayMs: number; recursive: boolean },
  ) {
    const scope = yield* Scope.make();
    const changes = yield* Queue.unbounded<string, MainProcessCallError>();
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const watcher = watch(targetPath, {
          ...(!options.recursive && { depth: 0 }),
          ignoreInitial: true,
          persistent: true,
        });
        for (const eventName of WATCH_EVENTS) {
          watcher.on(eventName, (changedPath: string) => {
            Queue.offerUnsafe(changes, changedPath);
          });
        }
        // Without a listener, chokidar's "error" event (EACCES, or the inotify
        // watch limit) would throw in the main process.
        watcher.on("error", (error) => {
          Queue.failCauseUnsafe(
            changes,
            Cause.fail(MainProcessCallError.make({ cause: error })),
          );
        });
        return watcher;
      }),
      (watcher) =>
        attempt(() => watcher.close()).pipe(
          Effect.catch((error) =>
            Effect.logError(
              `Could not close file watch ${watchId}`,
              error.cause,
            ),
          ),
        ),
    ).pipe(Scope.provide(scope));

    const changedPaths = new Set<string>();
    const flush = Effect.sync(() => {
      if (changedPaths.size === 0) return;
      send(`fs:watch:${watchId}`, { paths: [...changedPaths] });
      changedPaths.clear();
    });
    let timer: Fiber.Fiber<void> | null = null;
    // Each change restarts the delay, so a burst of changes is sent once.
    const deliver = Effect.gen(function* () {
      const changedPath = yield* Queue.take(changes);
      changedPaths.add(changedPath);
      if (options.delayMs === 0) {
        yield* flush;
        return;
      }
      if (timer !== null) yield* Fiber.interrupt(timer);
      timer = yield* Effect.forkChild(
        Effect.sleep(options.delayMs).pipe(Effect.andThen(flush)),
      );
    }).pipe(Effect.forever);

    const fiber = yield* Effect.forkDetach(
      deliver.pipe(
        Effect.catch((error) =>
          Effect.logError(`File watch ${watchId} failed`, error.cause),
        ),
        Effect.ensuring(
          Effect.suspend(() => {
            if (watchers.get(watchId)?.fiber === fiber)
              watchers.delete(watchId);
            return Scope.close(scope, Exit.void);
          }),
        ),
      ),
    );
    watchers.set(watchId, { ownerContentsId, fiber });
    return watchId;
  });

  const register = (handleIpc: HandleIpc) => {
    handleIpc("fs:mkdir", MkdirArgs, (_window, targetPath, options) =>
      runMainProcessEffect(
        attempt(() =>
          mkdir(pathAccess.resolve(targetPath), {
            recursive: options?.recursive === true,
          }),
        ).pipe(Effect.asVoid),
      ),
    );

    handleIpc("fs:read-dir", StringArg, (_window, targetPath) =>
      runMainProcessEffect(
        attempt(() =>
          readdir(pathAccess.resolve(targetPath), { withFileTypes: true }),
        ).pipe(
          Effect.map((entries) =>
            entries.map((entry) => ({
              isDirectory: entry.isDirectory(),
              isFile: entry.isFile(),
              isSymlink: entry.isSymbolicLink(),
              name: entry.name,
            })),
          ),
        ),
      ),
    );

    handleIpc("fs:read-text-file", StringArg, (_window, targetPath) =>
      runMainProcessEffect(
        attempt(() => readFile(pathAccess.resolve(targetPath), "utf8")),
      ),
    );

    handleIpc(
      "fs:write-text-file",
      WriteTextFileArgs,
      (_window, targetPath, contents) =>
        runMainProcessEffect(
          Effect.gen(function* () {
            const resolvedPath = yield* Effect.try({
              try: () => pathAccess.resolve(targetPath),
              catch: (cause) => MainProcessCallError.make({ cause }),
            });
            yield* attempt(() =>
              mkdir(path.dirname(resolvedPath), { recursive: true }),
            );
            yield* attempt(() => writeFile(resolvedPath, contents, "utf8"));
          }),
        ),
    );

    handleIpc("fs:watch", FsWatchArgs, (senderWindow, targetPath, options) =>
      runMainProcessEffect(
        Effect.suspend(() =>
          startWatch(
            nextWatchId++,
            senderWindow.webContents.id,
            pathAccess.resolve(targetPath),
            {
              delayMs: options?.delayMs ?? 0,
              recursive: options?.recursive !== false,
            },
          ),
        ),
      ),
    );

    handleIpc("fs:unwatch", FsUnwatchArgs, (_window, watchId) => {
      const registration = takeWatch(watchId);
      return registration && stopWatches([registration]);
    });
  };

  return {
    register,
    /** Stops the watches of a page that reloaded or closed. */
    cleanupForContents: (contentsId: number) => {
      const owned = [...watchers]
        .filter(([, { ownerContentsId }]) => ownerContentsId === contentsId)
        .map(([watchId]) => takeWatch(watchId))
        .filter((registration) => registration !== undefined);
      if (owned.length > 0) void stopWatches(owned);
    },
  };
}
