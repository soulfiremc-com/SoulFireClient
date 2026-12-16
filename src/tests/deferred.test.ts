import { expect } from "bun:test";
import { Deferred, Effect, Fiber } from "effect";
import { deferred, pending, untilAborted } from "@/tests/deferred";
import { effectTest, FixtureError, rejectionOf } from "@/tests/effect-test";

effectTest("a resolved deferred settles its promise with the value", () =>
  Effect.gen(function* () {
    const gate = deferred<number>();
    gate.resolve(1);
    gate.resolve(2);
    const value = yield* Effect.promise(() => gate.promise);
    expect(value).toBe(1);
  }),
);

effectTest(
  "a rejected deferred rejects its promise with the original error",
  () =>
    Effect.gen(function* () {
      const gate = deferred<undefined, Error>();
      const error = new Error("boom");
      gate.reject(error);
      const reason = yield* rejectionOf(() => gate.promise);
      expect(reason).toBe(error);
      const failure = yield* Effect.flip(gate.await);
      expect(failure).toBe(error);
    }),
);

effectTest("an Effect waits on the deferred until a fixture resolves it", () =>
  Effect.gen(function* () {
    const gate = deferred<string>();
    const completed = yield* Deferred.make<undefined>();
    const fiber = yield* gate.await.pipe(
      Effect.ensuring(Deferred.succeed(completed, undefined)),
      Effect.forkChild,
    );
    yield* Effect.yieldNow;
    const done = yield* Deferred.isDone(completed);
    expect(done).toBe(false);
    gate.resolve("open");
    const value = yield* Fiber.join(fiber);
    expect(value).toBe("open");
  }),
);

effectTest(
  "untilAborted resolves when the signal aborts, or at once if it already has",
  () => {
    const controller = new AbortController();
    return Effect.gen(function* () {
      const completed = yield* Deferred.make<undefined>();
      const waiting = yield* Effect.promise(() =>
        untilAborted(controller.signal),
      ).pipe(
        Effect.ensuring(Deferred.succeed(completed, undefined)),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      const done = yield* Deferred.isDone(completed);
      expect(done).toBe(false);
      controller.abort();
      yield* Fiber.join(waiting);
      yield* Effect.promise(() => untilAborted(controller.signal));
    });
  },
);

effectTest(
  "cancelled observers detach without losing the first settlement",
  () =>
    Effect.gen(function* () {
      const gate = deferred<number, FixtureError>();
      const cancelled = yield* Effect.forkChild(gate.await, {
        startImmediately: true,
      });
      const waiting = yield* Effect.forkChild(gate.await, {
        startImmediately: true,
      });
      yield* Fiber.interrupt(cancelled);
      gate.resolve(4);
      gate.reject(FixtureError.make({ message: "late rejection" }));
      gate.resolve(8);
      const first = yield* Fiber.join(waiting);
      const replay = yield* gate.await;
      expect([first, replay]).toEqual([4, 4]);
    }),
);

effectTest("pending never settles", () =>
  Effect.gen(function* () {
    const result = yield* Effect.promise(() => pending()).pipe(
      Effect.as("settled"),
      Effect.raceFirst(Effect.succeed("still pending")),
    );
    expect(result).toBe("still pending");
  }),
);
