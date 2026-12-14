import assert from "node:assert/strict";
import { test } from "node:test";
import {
  Code,
  ConnectError,
  createContextKey,
  createContextValues,
  createRouterTransport,
  type CallOptions,
} from "@connectrpc/connect";
import { Deferred, Effect, Fiber, Stream } from "effect";
import { LogsService } from "@/generated/soulfire/logs_pb";
import { effectTest } from "@/tests/effect-test";
import { createRpcClient, rpc, rpcStream, withSignal } from "./rpc";

effectTest(
  "generated unary clients preserve payloads, metadata, deadlines, and context",
  () =>
    Effect.gen(function* () {
      const key = createContextKey("default");
      let calls = 0;
      const received: string[] = [];
      const transport = createRouterTransport(
        (router) => {
          router.service(LogsService, {
            getPrevious(request, context) {
              calls++;
              assert.equal(request.count, 7);
              assert.equal(
                context.requestHeader.get("authorization"),
                "Bearer token",
              );
              assert.ok((context.timeoutMs() ?? 0) > 0);
              assert.ok((context.timeoutMs() ?? Infinity) <= 1000);
              context.responseHeader.set("x-request-id", "request-1");
              context.responseTrailer.set("x-finished", "true");
              return { messages: [{ id: "log-1", message: "Started" }] };
            },
          });
        },
        {
          transport: {
            interceptors: [
              (next) => (request) => {
                assert.equal(request.contextValues.get(key), "custom");
                return next(request);
              },
            ],
          },
        },
      );
      const client = createRpcClient(LogsService, transport);
      const request = client.getPrevious(
        { count: 7 },
        {
          headers: { authorization: "Bearer token" },
          timeoutMs: 1000,
          contextValues: createContextValues().set(key, "custom"),
          onHeader: (headers) => {
            received.push(headers.get("x-request-id") ?? "");
          },
          onTrailer: (trailers) => {
            received.push(trailers.get("x-finished") ?? "");
          },
        },
      );
      assert.equal(calls, 0);
      const response = yield* request;
      assert.equal(response.messages[0]?.id, "log-1");
      assert.equal(response.messages[0].message, "Started");
      assert.deepEqual(received, ["request-1", "true"]);
      assert.equal(calls, 1);
    }),
);

effectTest("Promise boundaries retain generated unary RPC errors", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(LogsService, {
        getPrevious() {
          throw new ConnectError("Expired token", Code.Unauthenticated, {
            "x-request-id": "request-1",
          });
        },
      });
    });
    const error = yield* Effect.flip(
      createRpcClient(LogsService, transport).getPrevious({}),
    );
    assert.ok(
      error instanceof ConnectError &&
        error.code === Code.Unauthenticated &&
        error.rawMessage === "Expired token" &&
        error.metadata.get("x-request-id") === "request-1",
    );
  }),
);

effectTest(
  "generated streams subscribe lazily and abort after finite consumption",
  () =>
    Effect.gen(function* () {
      const signals: AbortSignal[] = [];
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          async *subscribe(_, context) {
            signals.push(context.signal);
            yield {
              message: { id: String(signals.length), message: "Started" },
            };
            await new Promise<void>((resolve) => {
              if (context.signal.aborted) resolve();
              else
                context.signal.addEventListener(
                  "abort",
                  () => {
                    resolve();
                  },
                  {
                    once: true,
                  },
                );
            });
          },
        });
      });
      const stream = createRpcClient(LogsService, transport).subscribe({});
      assert.equal(signals.length, 0);
      for (const id of ["1", "2"]) {
        const response = yield* stream.pipe(Stream.take(1), Stream.runCollect);
        assert.equal(response[0]?.message?.id, id);
        assert.equal(signals.at(-1)?.aborted, true);
      }
      assert.notEqual(signals[0], signals[1]);
    }),
);

effectTest("caller cancellation stops a pending generated stream read", () =>
  Effect.gen(function* () {
    const started = Deferred.makeUnsafe<undefined>();
    let signal: AbortSignal | undefined;
    const transport = createRouterTransport((router) => {
      router.service(LogsService, {
        subscribe(_, context) {
          signal = context.signal;
          return {
            [Symbol.asyncIterator]: () => ({
              next: async () => {
                Deferred.doneUnsafe(started, Effect.undefined);
                await new Promise<void>((resolve) => {
                  if (context.signal.aborted) resolve();
                  else
                    context.signal.addEventListener(
                      "abort",
                      () => {
                        resolve();
                      },
                      {
                        once: true,
                      },
                    );
                });
                return { done: true, value: undefined };
              },
            }),
          };
        },
      });
    });
    // oxlint-disable-next-line effecttsgo/abort-controller-in-effect -- The test cancels through a signal that the caller owns.
    const controller = new AbortController();
    const result = yield* createRpcClient(LogsService, transport)
      .subscribe({}, { signal: controller.signal })
      .pipe(Stream.runDrain, Effect.result, Effect.forkChild);
    yield* Deferred.await(started);
    controller.abort();
    const exit = yield* Fiber.join(result);
    assert.equal(exit._tag, "Failure");
    assert.equal(exit.failure.code, Code.Canceled);
    assert.equal(signal?.aborted, true);
  }),
);

effectTest("unary calls are lazy and run afresh on each execution", () =>
  Effect.gen(function* () {
    let calls = 0;
    const request = rpc("Test.Get", async () => ++calls);
    assert.equal(calls, 0);
    const first = yield* request;
    const second = yield* request;
    assert.equal(first, 1);
    assert.equal(second, 2);
  }),
);

effectTest(
  "unary failures preserve Connect codes, metadata, and error identity",
  () =>
    Effect.gen(function* () {
      const error = new ConnectError("Expired token", Code.Unauthenticated, {
        "x-request-id": "request-1",
      });
      const result = yield* rpc("Test.Get", async () => {
        throw error;
      }).pipe(Effect.result);
      assert.equal(result._tag, "Failure");
      assert.equal(result.failure, error);
    }),
);

effectTest("interrupting a unary call aborts the transport signal", () =>
  Effect.gen(function* () {
    const started = Deferred.makeUnsafe<undefined>();
    let aborted = false;
    const fiber = yield* Effect.forkChild(
      rpc(
        "Test.Get",
        (signal) =>
          new Promise<void>((resolve) => {
            signal.addEventListener(
              "abort",
              () => {
                aborted = true;
                resolve();
              },
              { once: true },
            );
            Deferred.doneUnsafe(started, Effect.undefined);
          }),
      ),
    );
    yield* Deferred.await(started);
    yield* Fiber.interrupt(fiber);
    assert.equal(aborted, true);
  }),
);

effectTest(
  "streams are lazy and every consumer gets a fresh subscription",
  () =>
    Effect.gen(function* () {
      const signals: AbortSignal[] = [];
      let closed = 0;
      const stream = rpcStream("Test.Watch", (signal) => {
        signals.push(signal);
        return (async function* () {
          try {
            yield 1;
            yield 2;
          } finally {
            closed++;
          }
        })();
      });
      assert.equal(signals.length, 0);
      const first = yield* stream.pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(first, [1]);
      assert.equal(signals[0]?.aborted, true);
      const all = yield* stream.pipe(Stream.runCollect);
      assert.deepEqual(all, [1, 2]);
      assert.equal(signals[1]?.aborted, true);
      assert.notEqual(signals[0], signals[1]);
      assert.equal(closed, 2);
    }),
);

effectTest(
  "interrupting a pending stream read aborts before returning its iterator",
  () =>
    Effect.gen(function* () {
      const started = Deferred.makeUnsafe<undefined>();
      const events: string[] = [];
      const stream = rpcStream<number>("Test.Watch", (signal) => ({
        [Symbol.asyncIterator]: () => ({
          next: () =>
            new Promise<IteratorResult<number>>((resolve) => {
              signal.addEventListener(
                "abort",
                () => {
                  events.push("abort");
                  resolve({ done: true, value: undefined });
                },
                { once: true },
              );
              Deferred.doneUnsafe(started, Effect.undefined);
            }),
          return: async () => {
            events.push("return");
            return { done: true, value: undefined };
          },
        }),
      }));
      const fiber = yield* stream.pipe(Stream.runDrain, Effect.forkChild);
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      assert.deepEqual(events, ["abort", "return"]);
    }),
);

effectTest(
  "stream acquisition failures use the typed Connect error channel",
  () =>
    Effect.gen(function* () {
      const cause = new Error("Subscription failed");
      const result = yield* rpcStream("Test.Watch", () => {
        throw cause;
      }).pipe(Stream.runDrain, Effect.result);
      assert.equal(result._tag, "Failure");
      assert.ok(result.failure instanceof ConnectError);
      assert.equal(result.failure.code, Code.Unknown);
      assert.equal(result.failure.cause, cause);
    }),
);

effectTest(
  "stream read failures survive cleanup failures and release the subscription",
  () =>
    Effect.gen(function* () {
      const error = new ConnectError("Disconnected", Code.Unavailable);
      let signal: AbortSignal | undefined;
      let returned = false;
      const result = yield* rpcStream<number>(
        "Test.Watch",
        (subscriptionSignal) => {
          signal = subscriptionSignal;
          return {
            [Symbol.asyncIterator]: () => ({
              next: async () => {
                throw error;
              },
              return: async () => {
                returned = true;
                throw new Error("Cleanup failed");
              },
            }),
          };
        },
      ).pipe(Stream.runDrain, Effect.result);
      assert.equal(result._tag, "Failure");
      assert.equal(result.failure, error);
      assert.equal(signal?.aborted, true);
      assert.equal(returned, true);
    }),
);

effectTest(
  "streams without iterator.return still abort when the consumer finishes",
  () =>
    Effect.gen(function* () {
      let signal: AbortSignal | undefined;
      yield* rpcStream<number>("Test.Watch", (subscriptionSignal) => {
        signal = subscriptionSignal;
        return {
          [Symbol.asyncIterator]: () => ({
            next: async () => ({ done: false, value: 1 }),
          }),
        };
      }).pipe(Stream.take(1), Stream.runDrain);
      assert.equal(signal?.aborted, true);
    }),
);

const onHeader = () => {};

test("signal composition preserves call options and cancellation from either owner", () => {
  for (const owner of ["caller", "effect"] as const) {
    const caller = new AbortController();
    const effect = new AbortController();
    const headers = new Headers({ Authorization: "Bearer token" });
    const options: CallOptions = {
      signal: caller.signal,
      timeoutMs: 1000,
      headers,
      onHeader,
    };
    const composed = withSignal(options, effect.signal);
    assert.equal(composed.signal?.aborted, false);
    assert.equal(composed.timeoutMs, 1000);
    assert.equal(composed.headers, headers);
    // oxlint-disable-next-line typescript/unbound-method -- the test compares the forwarded callback by identity
    assert.equal(composed.onHeader, onHeader);
    assert.equal(options.signal, caller.signal);
    (owner === "caller" ? caller : effect).abort();
    assert.equal(composed.signal.aborted, true);
  }
  const controller = new AbortController();
  assert.equal(
    withSignal(undefined, controller.signal).signal,
    controller.signal,
  );
  controller.abort();
  assert.equal(
    withSignal({ signal: controller.signal }, new AbortController().signal)
      .signal?.aborted,
    true,
  );
});
