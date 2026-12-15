import test, { type TestContext, type TestOptions } from "node:test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer, type Scope } from "effect";
import { runTestPromise } from "../src/tests/run-test-promise.ts";

/**
 * Registers a `node:test` test whose body is an Effect, for script tests that
 * Node runs as well as Bun. The body gets the Node platform services and runs
 * in a scope that closes when it ends.
 */
export function effectNodeTest<A, E>(
  name: string,
  body: (
    t: TestContext,
  ) => Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>,
  options: TestOptions = {},
): void {
  test(name, options, (t) =>
    runTestPromise(
      Effect.gen(function* () {
        const services = yield* Layer.build(NodeServices.layer);
        yield* Effect.suspend(() => body(t)).pipe(
          Effect.provideContext(services),
        );
      }).pipe(Effect.scoped),
    ),
  );
}
