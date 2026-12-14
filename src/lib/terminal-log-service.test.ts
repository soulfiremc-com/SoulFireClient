import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { createRpcClient } from "@/lib/rpc";
import { Effect, Stream } from "effect";
import {
  LogScopeSchema,
  LogsService,
  LogStringSchema,
} from "@/generated/soulfire/logs_pb";
import { effectTest } from "@/tests/effect-test";
import { TerminalLogs, terminalLogsLayer } from "./terminal-log-service";

const scope = create(LogScopeSchema, { scope: { case: "global", value: {} } });

effectTest(
  "a finite stream consumer aborts the underlying Connect subscription",
  () =>
    Effect.gen(function* () {
      let aborted = false;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () => ({ messages: [] }),
          async *subscribe(_, context) {
            context.signal.addEventListener(
              "abort",
              () => {
                aborted = true;
              },
              { once: true },
            );
            yield {
              message: create(LogStringSchema, { id: "1", message: "Started" }),
            };
            await new Promise<void>((resolve) => {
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
      const layer = terminalLogsLayer(
        createRpcClient(LogsService, transport),
        scope,
      );
      yield* Effect.gen(function* () {
        const logs = yield* TerminalLogs;
        yield* logs.live.pipe(Stream.take(1), Stream.runDrain);
      }).pipe(Effect.provide(layer));
      assert.equal(aborted, true);
    }),
);

effectTest("history failures retain a typed operation at the RPC adapter", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(LogsService, {
        getPrevious: () => {
          throw new Error("Service unavailable");
        },
      });
    });
    const result = yield* TerminalLogs.pipe(
      Effect.flatMap((logs) => logs.history),
      Effect.provide(
        terminalLogsLayer(createRpcClient(LogsService, transport), scope),
      ),
      Effect.result,
    );
    assert.equal(result._tag, "Failure");
    assert.equal(result.failure._tag, "TerminalLogError");
    assert.equal(result.failure.operation, "history");
  }),
);
