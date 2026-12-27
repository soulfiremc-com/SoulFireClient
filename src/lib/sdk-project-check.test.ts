import assert from "node:assert/strict";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { BotService } from "@/generated/soulfire/bot_pb";
import { deferred, untilAborted } from "@/tests/deferred";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { checkSdkProject } from "./sdk-project-check";

effectTest(
  "an empty project works, and every deliberate check reads the selected project again",
  () =>
    Effect.gen(function* () {
      const reads: string[] = [];
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          getBotList({ instanceId }) {
            reads.push(instanceId);
            return { bots: [] };
          },
        });
      });
      const check = checkSdkProject(transport, "selected");
      assert.deepEqual(reads, []);
      const first = yield* check;
      const second = yield* check;
      assert.equal(first, "ready");
      assert.equal(second, "ready");
      assert.deepEqual(reads, ["selected", "selected"]);
    }),
);

effectTest(
  "project checks classify failures without returning server details or retrying",
  () =>
    Effect.gen(function* () {
      for (const [code, outcome] of [
        [Code.PermissionDenied, "denied"],
        [Code.Unauthenticated, "reconnect"],
        [Code.NotFound, "missing"],
        [Code.DeadlineExceeded, "timeout"],
        [Code.Unavailable, "unavailable"],
        [Code.Internal, "unavailable"],
      ] as const) {
        let reads = 0;
        const transport = createRouterTransport((router) => {
          router.service(BotService, {
            getBotList() {
              reads++;
              return runTestPromise(
                Effect.fail(new ConnectError("private server details", code)),
              );
            },
          });
        });
        const result = yield* checkSdkProject(transport, "project");
        assert.equal(result, outcome);
        assert.equal(reads, 1);
      }
    }),
);

effectTest(
  "a stalled project read times out and releases the pending request",
  () =>
    Effect.gen(function* () {
      const started = deferred<AbortSignal>();
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          getBotList(_, { signal }) {
            started.resolve(signal);
            return runTestPromise(
              Effect.promise(() => untilAborted(signal)).pipe(
                Effect.as({ bots: [] }),
              ),
            );
          },
        });
      });
      const fiber = yield* Effect.forkChild(
        checkSdkProject(transport, "selected"),
      );
      const signal = yield* started.await;
      yield* TestClock.adjust("8 seconds");
      const result = yield* Fiber.join(fiber);
      assert.equal(result, "timeout");
      assert.equal(signal.aborted, true);
    }),
  { testServices: true },
);
