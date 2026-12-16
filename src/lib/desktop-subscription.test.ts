import assert from "node:assert/strict";
import { Deferred, Effect, Exit, Fiber, Scope, Stream } from "effect";
import { effectTest } from "@/tests/effect-test";
import { desktopSubscription, readyVersions } from "./desktop-subscription";
import { forkApp, runAppPromise } from "./runtime";

effectTest("shutdown during registration waits for unwatch to finish", () =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<undefined>();
    const starting = yield* Deferred.make<undefined>();
    const registered = yield* Deferred.make<undefined>();
    const releasing = yield* Deferred.make<undefined>();
    const released = yield* Deferred.make<undefined>();
    let stops = 0;
    const scope = yield* Scope.make();
    const signal = yield* Effect.abortSignal.pipe(
      Effect.provideService(Scope.Scope, scope),
    );
    const task = forkApp(
      desktopSubscription(() =>
        runAppPromise(
          starting.pipe(
            Deferred.succeed(undefined),
            Effect.andThen(Deferred.await(registered)),
            Effect.as(() => {
              stops++;
              return runAppPromise(
                releasing.pipe(
                  Deferred.succeed(undefined),
                  Effect.andThen(Deferred.await(released)),
                ),
              );
            }),
          ),
        ),
      ).pipe(
        Effect.andThen(Effect.never),
        Effect.scoped,
        Effect.ensuring(Deferred.succeed(done, undefined)),
      ),
      { signal },
    );
    yield* Deferred.await(starting);
    yield* Scope.close(scope, Exit.void);
    yield* Deferred.succeed(registered, undefined);
    yield* Deferred.await(releasing);
    const finished = yield* Deferred.isDone(done);
    assert.equal(finished, false);
    yield* Deferred.succeed(released, undefined);
    const exit = yield* Fiber.await(task);
    assert.ok(Exit.hasInterrupts(exit));
    assert.equal(stops, 1);
  }),
);

effectTest("the update listener is removed when the ready stream ends", () =>
  Effect.gen(function* () {
    let stops = 0;
    const result = yield* readyVersions({
      onReady: (callback) => {
        callback("1");
        return Promise.resolve(() => {
          stops++;
        });
      },
      getReady: () => Promise.resolve("2"),
    }).pipe(Stream.take(2), Stream.runCollect);
    assert.deepEqual(result, ["1", "2"]);
    assert.equal(stops, 1);
  }),
);
