import { expect } from "bun:test";
import { Deferred, Effect, Fiber } from "effect";
import { effectTest } from "@/tests/effect-test";
import { serialAccess } from "./serial-access.ts";

effectTest(
  "an interrupted waiter never enters the queue and a cancelled holder releases its permit",
  () =>
    Effect.gen(function* () {
      const run = serialAccess();
      const entered = yield* Deferred.make<undefined>();
      const events: string[] = [];
      const holding = entered.pipe(
        Deferred.succeed(undefined),
        Effect.andThen(Effect.never),
        run,
      );
      const holder = yield* Effect.forkChild(holding);
      yield* Deferred.await(entered);
      const record = (id: string) =>
        run(
          Effect.sync(() => {
            events.push(id);
          }),
        );
      const cancelled = yield* Effect.forkChild(record("cancelled"), {
        startImmediately: true,
      });
      const next = yield* Effect.forkChild(record("next"), {
        startImmediately: true,
      });
      expect(events).toEqual([]);
      yield* Fiber.interrupt(cancelled);
      yield* Fiber.interrupt(holder);
      yield* Fiber.join(next);
      yield* record("last");
      expect(events).toEqual(["next", "last"]);
    }),
);
