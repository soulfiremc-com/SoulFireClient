import { deepEqual } from "@tanstack/react-router";
import { Console, Effect, Option, FiberSet, Queue, Stream } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import type { SystemInfo } from "@/components/providers/system-info-context.tsx";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import { externalCall } from "@/lib/external-call.ts";

const profileDirectory = Effect.gen(function* () {
  const configDirectory = yield* externalCall(() =>
    desktop.path.appConfigDir(),
  );
  return yield* externalCall(() =>
    desktop.path.resolve(configDirectory, "profile"),
  );
});

const readProfileNames = Effect.gen(function* () {
  const directory = yield* profileDirectory;
  yield* externalCall(() => desktop.fs.mkdir(directory, { recursive: true }));
  const files = yield* externalCall(() => desktop.fs.readDir(directory));
  return files
    .filter((file) => file.isFile)
    .filter((file) => file.name)
    .map((file) => file.name)
    .filter((file) => file.endsWith(".json"));
});

// A missing or unreadable profile folder must not stop the app from
// loading. The profile pickers show an empty list instead.
const availableProfiles = readProfileNames.pipe(
  Effect.catchTag("ExternalCallError", (error) =>
    Console.error(error).pipe(Effect.as([])),
  ),
);

const loadSystemInfo = Effect.all(
  [
    externalCall(() => desktop.system.getInfo()),
    availableProfiles,
    externalCall(() => desktop.integratedServer.getVersion()),
  ],
  { concurrency: "unbounded" },
).pipe(
  Effect.map(([desktopInfo, profiles, sfServerVersion]): SystemInfo => ({
    availableProfiles: profiles,
    osType: desktopInfo.os.type,
    osVersion: desktopInfo.os.version,
    platformName: desktopInfo.os.platform,
    osLocale: desktopInfo.os.locale,
    archName: desktopInfo.os.arch,
    sfServerVersion,
  })),
);

/** Emits once for every change in the profile folder. */
const profileChanges = Stream.callback<undefined>((queue) =>
  Effect.gen(function* () {
    const dispatch = yield* FiberSet.makeRuntime();
    const directory = yield* profileDirectory;
    yield* Effect.acquireRelease(
      externalCall(() =>
        desktop.fs.watch(
          directory,
          () => {
            dispatch(Queue.offer(queue, undefined));
          },
          { delayMs: 500, recursive: true },
        ),
      ),
      (unwatch) =>
        Effect.sync(() => {
          unwatch();
        }),
    );
  }).pipe(
    // Without the watcher the profile list keeps its startup value.
    Effect.catchTag("ExternalCallError", (error) => Console.error(error)),
  ),
);

/**
 * The desktop system details and saved profile names, or `null` outside the
 * desktop app. The profile list updates when the profile folder changes. A
 * failed refresh is logged and keeps the last value.
 */
export const systemInfoAtom: Atom.Atom<
  AsyncResult.AsyncResult<SystemInfo | null, unknown>
> = isDesktopApp()
  ? Atom.make(
      Stream.fromEffect(loadSystemInfo).pipe(
        Stream.concat(
          profileChanges.pipe(
            Stream.mapEffect(() =>
              loadSystemInfo.pipe(
                Effect.tapError((error) => Console.error(error)),
                Effect.option,
              ),
            ),
            Stream.filter(Option.isSome),
            Stream.map((info) => info.value),
          ),
        ),
        Stream.changesWith(deepEqual),
      ),
    ).pipe(Atom.keepAlive)
  : Atom.make(AsyncResult.success(null));
