import { Effect, FiberSet, Queue, Stream } from "effect";
import { Atom } from "effect/reactivity";
import type { SoulFireDesktopApi } from "@/lib/desktop-api";
import { externalCall } from "@/lib/external-call.ts";

type AppWindow = SoulFireDesktopApi["window"];

interface WindowMaximized {
  readonly appWindow: AppWindow;
  readonly onChange: (maximized: boolean) => void;
}

const readMaximized = ({ appWindow, onChange }: WindowMaximized) =>
  externalCall(() => appWindow.isMaximized()).pipe(
    Effect.andThen((maximized) =>
      Effect.sync(() => {
        onChange(maximized);
      }),
    ),
    // The POV window can close while a read is pending. Keep the last known
    // state instead of reporting the failure.
    Effect.catch(() =>
      Effect.logDebug("The POV window stopped reporting its maximized state"),
    ),
  );

const resizes = (appWindow: AppWindow) =>
  Stream.callback<undefined>((queue) =>
    Effect.gen(function* () {
      const dispatch = yield* FiberSet.makeRuntime();
      yield* Effect.acquireRelease(
        externalCall(() =>
          appWindow.onResized(() => {
            dispatch(Queue.offer(queue, undefined));
          }),
        ),
        (unlisten) =>
          Effect.sync(() => {
            unlisten();
          }),
      ).pipe(
        Effect.catch(() =>
          Effect.logDebug("Could not listen for POV window resizes"),
        ),
      );
    }),
  );

/**
 * Reports whether the window is maximized now and after every resize, until
 * it is interrupted.
 */
export const makeWindowMaximizedAtom = () =>
  Atom.fn((watch: WindowMaximized) =>
    Stream.make(undefined).pipe(
      Stream.concat(resizes(watch.appWindow)),
      Stream.runForEach(() => readMaximized(watch)),
    ),
  );

/** Maximizes the window, or restores it when it is maximized. */
export const toggleMaximizedAtom = Atom.fn(
  Effect.fn("toggleMaximized")(function* ({
    appWindow,
    onChange,
  }: WindowMaximized) {
    const maximized = yield* externalCall(() => appWindow.isMaximized());
    yield* externalCall(() =>
      maximized ? appWindow.unmaximize() : appWindow.maximize(),
    );
    yield* Effect.sync(() => {
      onChange(!maximized);
    });
  }),
);
