import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { watch, type FSWatcher } from "chokidar";

import { Deferred, Effect, Exit, Record as Rec } from "effect";
import { effectTest } from "@/tests/effect-test";

/**
 * Listens for one watcher event from the moment it is called, so a test can
 * start listening before it changes the file. Waits at most 5 seconds.
 */
function event(watcher: FSWatcher, name: string, target: string) {
  const seen = Deferred.makeUnsafe<undefined>();
  const listener = (kind: string, changed: string) => {
    if (kind === name && changed === target)
      Deferred.doneUnsafe(seen, Exit.succeed(undefined));
  };
  watcher.on("all", listener);
  return Deferred.await(seen).pipe(
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.die(`Missing ${name} event for ${target}`),
    }),
    Effect.ensuring(
      Effect.sync(() => {
        watcher.off("all", listener);
      }),
    ),
  );
}

const ready = (watcher: FSWatcher) =>
  Effect.callback<undefined>((resume) => {
    watcher.once("ready", () => {
      resume(Effect.undefined);
    });
    watcher.once("error", (error) => {
      resume(Effect.die(error));
    });
  });

/** Makes a temporary directory that is removed when the test ends. */
const tempDirectory = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(path.join(tmpdir(), "sf-watch-"))),
  (directory) =>
    Effect.promise(() => rm(directory, { recursive: true, force: true })),
);

/** Starts a watcher that is closed when the test ends. */
const watcherOf = (...args: Parameters<typeof watch>) =>
  Effect.acquireRelease(
    Effect.sync(() => watch(...args)),
    (watcher) => Effect.promise(() => watcher.close()),
  );

// Late events can only be ruled out by waiting a while on the real file system.
const quietPeriod = Effect.sleep("200 millis");

effectTest(
  "desktop file watching reports create, edit, rename and deletion and releases handles",
  () =>
    Effect.gen(function* () {
      const directory = yield* tempDirectory;
      const original = path.join(directory, "original.txt");
      yield* Effect.promise(() => writeFile(original, "initial"));
      const watcher = yield* watcherOf(directory, {
        depth: 0,
        ignoreInitial: true,
        persistent: true,
      });
      yield* ready(watcher);
      let observed = event(watcher, "change", original);
      yield* Effect.promise(() => writeFile(original, "updated content"));
      yield* observed;
      const created = path.join(directory, "created.txt");
      observed = event(watcher, "add", created);
      yield* Effect.promise(() => writeFile(created, "new file"));
      yield* observed;
      const renamed = path.join(directory, "renamed.txt");
      const renamedEvents = Effect.all(
        [event(watcher, "unlink", original), event(watcher, "add", renamed)],
        { concurrency: "unbounded" },
      );
      yield* Effect.promise(() => rename(original, renamed));
      yield* renamedEvents;
      observed = event(watcher, "unlink", renamed);
      yield* Effect.promise(() => rm(renamed));
      yield* observed;
      yield* Effect.promise(() => watcher.close());
      assert.deepEqual(Rec.keys(watcher.getWatched()), []);
      let lateEvents = 0;
      watcher.on("all", () => {
        lateEvents++;
      });
      yield* Effect.promise(() => writeFile(original, "after closing"));
      yield* quietPeriod;
      assert.equal(lateEvents, 0);
    }),
);

effectTest(
  "recursive desktop watching includes nested files while depth zero excludes them",
  () =>
    Effect.gen(function* () {
      const directory = yield* tempDirectory;
      const nested = path.join(directory, "nested");
      yield* Effect.promise(() => mkdir(nested));
      const recursive = yield* watcherOf(directory, {
        ignoreInitial: true,
        persistent: true,
      });
      const shallow = yield* watcherOf(directory, {
        depth: 0,
        ignoreInitial: true,
        persistent: true,
      });
      yield* Effect.all([ready(recursive), ready(shallow)], {
        concurrency: "unbounded",
      });
      const target = path.join(nested, "nested.txt");
      const shallowPaths: string[] = [];
      shallow.on("all", (_kind, changed) => {
        shallowPaths.push(changed);
      });
      const observed = event(recursive, "add", target);
      yield* Effect.promise(() => writeFile(target, "nested content"));
      yield* observed;
      yield* quietPeriod;
      assert.equal(shallowPaths.includes(target), false);
    }),
);
