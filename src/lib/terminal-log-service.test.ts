import { runTestPromise } from "@/tests/run-test-promise";
import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport, type Transport } from "@connectrpc/connect";
import { createRpcClient } from "@/lib/rpc";
import { Context, Effect, Layer, Stream } from "effect";
import {
  LogScopeSchema,
  LogsService,
  LogStringSchema,
} from "@/generated/soulfire/logs_pb";
import { FixtureError, effectTest } from "@/tests/effect-test";
import { TerminalLogs, terminalLogsLayer } from "./terminal-log-service";
import { untilAborted } from "@/tests/deferred";

const scope = create(LogScopeSchema, { scope: { case: "global", value: {} } });

/** Builds the terminal log service in the test's scope. */
const buildTerminalLogs = (transport: Transport) =>
  Layer.build(
    terminalLogsLayer(createRpcClient(LogsService, transport), scope),
  ).pipe(Effect.map(Context.get(TerminalLogs)));

effectTest(
  "a finite stream consumer aborts the underlying Connect subscription",
  () =>
    Effect.gen(function* () {
      let aborted = false;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () => ({ messages: [] }),
          subscribe: (_, context) =>
            Stream.suspend(() => {
              context.signal.addEventListener(
                "abort",
                () => {
                  aborted = true;
                },
                { once: true },
              );
              return Stream.make({
                message: create(LogStringSchema, {
                  id: "1",
                  message: "Started",
                }),
              });
            }).pipe(
              Stream.concat(
                Effect.promise(() => untilAborted(context.signal)).pipe(
                  Stream.fromEffect,
                  Stream.drain,
                ),
              ),
              Stream.toAsyncIterable,
            ),
        });
      });
      const logs = yield* buildTerminalLogs(transport);
      yield* logs.live.pipe(Stream.take(1), Stream.runDrain);
      assert.equal(aborted, true);
    }),
);

effectTest("history failures retain a typed operation at the RPC adapter", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(LogsService, {
        getPrevious: () =>
          FixtureError.make({ message: "Service unavailable" }).pipe(
            Effect.fail,
            runTestPromise,
          ),
      });
    });
    const logs = yield* buildTerminalLogs(transport);
    const result = yield* Effect.result(logs.history);
    assert.equal(result._tag, "Failure");
    assert.equal(result.failure._tag, "TerminalLogError");
    assert.equal(result.failure.operation, "history");
  }),
);
