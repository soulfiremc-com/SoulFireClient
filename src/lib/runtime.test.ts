import assert from "node:assert/strict";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { effectTest } from "@/tests/effect-test";
import { forkApp } from "./runtime";

effectTest(
  "aborting a host task interrupts the fiber and releases its resources once",
  () => {
    const controller = new AbortController();
    return Effect.gen(function* () {
      const started = yield* Deferred.make<undefined>();
      let releases = 0;
      const task = forkApp(
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(
            Effect.sync(() => {
              releases++;
            }),
          ),
        ),
        { signal: controller.signal },
      );
      yield* Deferred.await(started);
      controller.abort();
      controller.abort();
      const exit = yield* Fiber.await(task);
      assert.ok(Exit.hasInterrupts(exit));
      assert.equal(releases, 1);
    });
  },
);
