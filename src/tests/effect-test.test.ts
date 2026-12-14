import { TaggedError as TaggedFailure } from "effect/Schema";
import { expect, test } from "bun:test";
import { Cause, Context, Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { effectTest, runEffectTest } from "@/tests/effect-test";

class Greeting extends Context.Service<Greeting, string>()(
  "soulfire/tests/effect-test.test/Greeting",
) {}

class Boom extends TaggedFailure<Boom, { readonly brand: unique symbol }>()(
  "Boom",
  { message: Schema.String },
) {}

test("runs finalizers after the test body", async () => {
  const events: string[] = [];
  await runEffectTest(() =>
    Effect.acquireRelease(
      Effect.sync(() => events.push("acquire")),
      () => Effect.sync(() => events.push("release")),
    ).pipe(Effect.andThen(Effect.sync(() => events.push("use")))),
  );
  expect(events).toStrictEqual(["acquire", "use", "release"]);
});

test("rejects with the original error and its message", async () => {
  const failure = await runEffectTest(() =>
    Effect.fail(Boom.make({ message: "the server is offline" })),
  ).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Boom);
  expect(failure).toHaveProperty("message", "the server is offline");
});

test("rejects with every reason when the cause has several", async () => {
  const first = Cause.fail(Boom.make({ message: "first" }));
  const cause = Cause.combine(first, Cause.die(new Error("second")));
  const failure = await runEffectTest(() => Effect.failCause(cause)).catch(
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(Boom);
  expect(String(failure)).toContain("first");
  expect(String(failure)).toContain("second");
});

const released: string[] = [];

test("interrupts the body when the test ends", () => {
  // The body never finishes. Ending the test must interrupt it and run its finalizer.
  void runEffectTest(() =>
    Effect.acquireRelease(Effect.void, () =>
      Effect.sync(() => released.push("released")),
    ).pipe(Effect.andThen(Effect.never)),
  );
});

test("the interrupted body ran its finalizer", () => {
  expect(released).toStrictEqual(["released"]);
});

effectTest(
  "provides the layer and the test clock",
  () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.sleep("1 hour").pipe(Effect.andThen(Greeting)),
      );
      yield* TestClock.adjust("1 hour");
      const greeting = yield* Fiber.join(fiber);
      expect(greeting).toBe("hello");
    }),
  { layer: Layer.succeed(Greeting)("hello"), testServices: true },
);

effectTest.skip("skips a test", () =>
  Effect.sync(() => {
    throw new Error("A skipped test must not run");
  }),
);
