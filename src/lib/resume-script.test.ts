import assert from "node:assert/strict";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Effect, Fiber } from "effect";
import { ScriptService } from "@/generated/soulfire/script_pb";
import { effectTest } from "@/tests/effect-test";
import { activateScript } from "./resume-script";
import { deferred } from "@/tests/deferred";

effectTest(
  "resume waits for acknowledgement and releases the monitoring stream",
  () =>
    Effect.gen(function* () {
      const acknowledgement = deferred();
      const requestReceived = deferred();
      let completed = false;
      let signal: AbortSignal | undefined;
      const transport = createRouterTransport(
        (router) => {
          router.service(ScriptService, {
            async *activateScript(request) {
              assert.equal(request.instanceId, "instance");
              assert.equal(request.scriptId, "script");
              yield {
                event: { case: "nodeStarted", value: { nodeId: "trigger" } },
              };
              requestReceived.resolve();
              await acknowledgement.promise;
              yield {
                event: {
                  case: "scriptStarted",
                  value: { scriptId: request.scriptId },
                },
              };
            },
          });
        },
        {
          transport: {
            interceptors: [
              (next) => (request) => {
                signal = request.signal;
                return next(request);
              },
            ],
          },
        },
      );
      const resumed = yield* activateScript(
        transport,
        "instance",
        "script",
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            completed = true;
          }),
        ),
        Effect.forkChild,
      );
      yield* requestReceived.await;
      assert.equal(completed, false);
      acknowledgement.resolve();
      yield* Fiber.join(resumed);
      assert.equal(signal?.aborted, true);
    }),
);

effectTest("resume propagates server rejection after progress events", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(ScriptService, {
        async *activateScript() {
          yield {
            event: { case: "nodeStarted", value: { nodeId: "trigger" } },
          };
          throw new ConnectError("Invalid graph", Code.InvalidArgument);
        },
      });
    });
    const error = yield* Effect.flip(
      activateScript(transport, "instance", "script"),
    );
    assert.ok(
      error instanceof ConnectError && error.code === Code.InvalidArgument,
    );
  }),
);

effectTest("resume rejects a stream that ends before acknowledgement", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(ScriptService, {
        async *activateScript() {
          yield {
            event: { case: "nodeStarted", value: { nodeId: "trigger" } },
          };
        },
      });
    });
    yield* Effect.flip(activateScript(transport, "instance", "script"));
  }),
);
