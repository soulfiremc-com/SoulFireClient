import { Console, Effect, FiberSet, Queue, Stream } from "effect";
import type { SoulFireDesktopApi } from "./desktop-api";
import { externalCall } from "./external-call";

/** Wait for registration even if the scope closes while IPC is in flight. */
export const desktopSubscription = (
  register: () => Promise<() => void | Promise<void>>,
) =>
  Effect.acquireRelease(externalCall(register), (stop) =>
    externalCall(() => Promise.resolve(stop())).pipe(
      Effect.catchTag("ExternalCallError", (error) => Console.error(error)),
    ),
  );

export const readyVersions = (
  updates: Pick<SoulFireDesktopApi["updates"], "onReady" | "getReady">,
) =>
  Stream.callback<string>((queue) =>
    Effect.gen(function* () {
      const dispatch = yield* FiberSet.makeRuntime();
      yield* desktopSubscription(() =>
        updates.onReady((version) => {
          dispatch(Queue.offer(queue, version));
        }),
      ).pipe(
        Effect.catchTag("ExternalCallError", (error) => Console.error(error)),
      );
      yield* externalCall(() => updates.getReady()).pipe(
        Effect.flatMap((version) =>
          version === null ? Effect.void : Queue.offer(queue, version),
        ),
        Effect.catchTag("ExternalCallError", (error) => Console.error(error)),
        Effect.forkScoped,
      );
    }),
  ).pipe(Stream.changes);
