import assert from "node:assert/strict";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Effect, Fiber, Stream } from "effect";
import {
  type ScriptEventSchema,
  ScriptService,
} from "@/generated/soulfire/script_pb";
import { effectTest } from "@/tests/effect-test";
import { activateScript } from "./resume-script";
import { deferred } from "@/tests/deferred";

type ActivationEvent = MessageInitShape<typeof ScriptEventSchema>;

/** Streams activation events in order. */
const events = (...items: ActivationEvent[]) => Stream.fromIterable(items);

/** Emits nothing and ends when the effect does. */
const waitFor = (effect: Effect.Effect<unknown>) =>
  Stream.fromEffect(effect).pipe(Stream.drain);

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
            activateScript: (request) =>
              Stream.suspend(() => {
                assert.equal(request.instanceId, "instance");
                assert.equal(request.scriptId, "script");
                return events({
                  event: { case: "nodeStarted", value: { nodeId: "trigger" } },
                });
              }).pipe(
                Stream.concat(
                  waitFor(
                    Effect.sync(() => {
                      requestReceived.resolve();
                    }).pipe(Effect.andThen(acknowledgement.await)),
                  ),
                ),
                Stream.concat(
                  events({
                    event: {
                      case: "scriptStarted",
                      value: { scriptId: request.scriptId },
                    },
                  }),
                ),
                Stream.toAsyncIterable,
              ),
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
        activateScript: () =>
          events({
            event: { case: "nodeStarted", value: { nodeId: "trigger" } },
          }).pipe(
            Stream.concat(
              Stream.fail(
                new ConnectError("Invalid graph", Code.InvalidArgument),
              ),
            ),
            Stream.toAsyncIterable,
          ),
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
        activateScript: () =>
          Stream.toAsyncIterable(
            events({
              event: { case: "nodeStarted", value: { nodeId: "trigger" } },
            }),
          ),
      });
    });
    yield* Effect.flip(activateScript(transport, "instance", "script"));
  }),
);
