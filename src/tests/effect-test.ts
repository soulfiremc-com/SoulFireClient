import assert from "node:assert/strict";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { afterAll, beforeAll, describe, onTestFinished, test } from "bun:test";

import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Scope,
  Schema,
} from "effect";
import { TestClock, TestConsole } from "effect/testing";

import { callbackSignal } from "../lib/callback-signal.ts";
import { runTestPromise } from "./run-test-promise.ts";

export { runTestPromise };

/** A simulated failure of a service, transport or platform API. */
export class FixtureError extends TaggedFailure<
  FixtureError,
  { readonly brand: unique symbol }
>()("FixtureError", { message: Schema.String }) {}

type TestServices = TestClock.TestClock | TestConsole.TestConsole;

type Requirements<RS, ROut, T extends boolean> =
  | Scope.Scope
  | RS
  | ROut
  | (T extends true ? TestServices : never);

type EffectTestOptions<ROut, LE, RS, T extends boolean> = Readonly<{
  /** Built for each test and released when it ends. It may use the services of `effectDescribe`. */
  layer?: Layer.Layer<ROut, LE, RS>;
  /** Provides `TestClock` and `TestConsole`. Time then moves only through `TestClock.adjust`. */
  testServices?: T;
  /** Overrides Bun's per-test timeout in milliseconds. */
  timeout?: number;
}>;

type Register<RS, Args extends readonly unknown[]> = <
  A,
  E,
  ROut = never,
  LE = never,
  T extends boolean = false,
>(
  name: string,
  self: (...args: Args) => Effect.Effect<A, E, Requirements<RS, ROut, T>>,
  options?: EffectTestOptions<ROut, LE, RS, T>,
) => void;

type Services<RS, ES> = Effect.Effect<Context.Context<RS>, ES>;

const testServices = Layer.mergeAll(TestConsole.layer, TestClock.layer());
const noServices: Services<never, never> = Effect.succeed(Context.empty());

// Throw the original error when there is one, so Bun prints its message and stack.
function toError(cause: Cause.Cause<unknown>): Error {
  const error = Cause.squash(cause);
  if (cause.reasons.length === 1 && error instanceof Error) return error;
  return new Error(Cause.pretty(cause), { cause });
}

function run<A, E, RS, ES, ROut, LE, T extends boolean>(
  services: Services<RS, ES>,
  self: () => Effect.Effect<A, E, Requirements<RS, ROut, T>>,
  options: EffectTestOptions<ROut, LE, RS, T>,
): Promise<void> {
  const layer = Layer.merge(
    options.layer ?? Layer.empty,
    options.testServices === true ? testServices : Layer.empty,
  );
  const program = Effect.gen(function* () {
    const shared = yield* services;
    const local = yield* Layer.build(layer).pipe(Effect.provideContext(shared));
    // A per-test layer replaces a shared service with the same key.
    return yield* Effect.suspend(self).pipe(
      Effect.provideContext(Context.merge(shared, local)),
    );
  }).pipe(Effect.scoped);
  const started = callbackSignal<Fiber.Fiber<A, E | ES | LE>>();
  let finished = false;
  // Bun stops waiting for a test that timed out. Interrupt it and wait for its finalizers.
  onTestFinished(() => {
    finished = true;
    return runTestPromise(started.await.pipe(Effect.flatMap(Fiber.interrupt)));
  });
  return runTestPromise(
    Effect.forkChild(
      // The body type only allows services that the scope, the shared layer and the test layers provide.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion, effecttsgo/unsafe-effect-type-assertion -- TypeScript cannot reduce the excluded generic services to never.
      program as Effect.Effect<A, E | ES | LE>,
      // Start the body now, so an interrupt right after the test ends still runs its finalizers.
      { startImmediately: true },
    ).pipe(
      Effect.flatMap((fiber) => {
        started.resolve(fiber);
        return Fiber.await(fiber);
      }),
      Effect.flatMap((result) =>
        // After a timeout Bun already failed the test, so the interruption is not reported again.
        Exit.isFailure(result) && !finished
          ? result.cause.pipe(toError, Effect.fail)
          : Effect.void,
      ),
    ),
  );
}

/**
 * Calls a Promise-returning API of the code under test and gives the error it
 * rejects with. The test fails when the Promise resolves.
 */
export const rejectionOf = (call: () => Promise<unknown>) =>
  Effect.promise(call).pipe(
    Effect.matchCause({
      onFailure: Cause.squash,
      onSuccess: () =>
        assert.fail("Expected the Promise to reject, but it resolved"),
    }),
  );

/** Runs an Effect test body in a scope. Bun's timeout or the test end interrupts it. */
export function runEffectTest<
  A,
  E,
  ROut = never,
  LE = never,
  T extends boolean = false,
>(
  self: () => Effect.Effect<A, E, Requirements<never, ROut, T>>,
  options: EffectTestOptions<ROut, LE, never, T> = {},
): Promise<void> {
  return run(noServices, self, options);
}

function register<RS, ES, Args extends readonly unknown[]>(
  services: Services<RS, ES>,
  define: (
    name: string,
    fn: (...args: Args) => Promise<void>,
    timeout?: number,
  ) => void,
): Register<RS, Args> {
  return (name, self, options = {}) => {
    define(
      name,
      (...args) => run(services, () => self(...args), options),
      options.timeout,
    );
  };
}

function make<RS, ES>(services: Services<RS, ES>) {
  // The same overloads as `test.each`: Bun passes the items of an array case as separate arguments.
  function each<Case extends Readonly<[unknown, ...unknown[]]>>(
    cases: readonly Case[],
  ): Register<RS, [...Case]>;
  function each<Case extends readonly unknown[]>(
    cases: readonly Case[],
  ): Register<RS, [...Case]>;
  function each<Case>(cases: readonly Case[]): Register<RS, [Case]>;
  function each(cases: readonly unknown[]): Register<RS, readonly unknown[]> {
    return register(services, test.each([...cases]));
  }
  return Object.assign(register<RS, ES, []>(services, test), {
    // Bun throws when `test.only` is read in CI, so read it only when a test uses `.only`.
    only: register<RS, ES, []>(services, (name, fn, timeout) => {
      test.only(name, fn, timeout);
    }),
    skip: register<RS, ES, []>(services, test.skip),
    /** Registers one test for each case, with names formatted like `test.each`. */
    each,
  });
}

type EffectTest<RS, ES = never> = ReturnType<typeof make<RS, ES>>;

/** Registers a `bun:test` test whose body is an Effect. */
export const effectTest: EffectTest<never> = make(noServices);

/**
 * Groups tests that share one layer. The layer is built once before the first test and
 * released after the last one. If it fails to build, each test fails with its error.
 *
 * Prefer the per-test `layer` option, which keeps tests isolated. Use this block only for
 * expensive setup or for state that the tests share on purpose.
 */
export function effectDescribe<RS, E>(
  name: string,
  layer: Layer.Layer<RS, E>,
  body: (it: EffectTest<RS, E>) => void,
): void {
  describe(name, () => {
    let release: Effect.Effect<void> = Effect.void;
    let services: Services<RS, E | Cause.NoSuchElementError> = Effect.fail(
      new Cause.NoSuchElementError(`The layer of "${name}" is not built.`),
    );
    beforeAll(() =>
      runTestPromise(
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          release = Scope.close(scope, Exit.void);
          services = yield* layer.pipe(
            Layer.buildWithScope(scope),
            Effect.exit,
          );
        }),
      ),
    );
    afterAll(() => runTestPromise(release));
    body(make(Effect.suspend(() => services)));
  });
}
