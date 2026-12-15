import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { QueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import {
  BotDesiredState,
  BotListResponseSchema,
  BotRuntimeState,
  BotStatusSchema,
} from "@/generated/soulfire/bot_pb";
import { reconcileBotStatuses, shareBotListData } from "./bot-status-cache.ts";
import { deferred } from "@/tests/deferred";
import { effectTest, runTestPromise } from "@/tests/effect-test";

effectTest(
  "an in-flight list cannot roll back a streamed lifecycle change",
  () =>
    Effect.gen(function* () {
      const client = yield* Effect.acquireRelease(
        Effect.sync(() => new QueryClient()),
        (created) =>
          Effect.sync(() => {
            created.clear();
          }),
      );
      const options = {
        queryKey: ["bot-status", "instance"],
        structuralSharing: shareBotListData,
      };
      const before = create(BotListResponseSchema, {
        bots: [
          {
            profileId: "bot",
            isOnline: true,
            pingMs: 10,
            status: {
              profileId: "bot",
              desiredState: BotDesiredState.RUNNING,
              runtimeState: BotRuntimeState.RUNNING,
              updatedAt: { seconds: 5n, nanos: 0 },
            },
          },
        ],
      });
      const stopped = create(BotStatusSchema, {
        profileId: "bot",
        desiredState: BotDesiredState.STOPPED,
        runtimeState: BotRuntimeState.STOPPED,
        updatedAt: { seconds: 5n, nanos: 1 },
      });
      const response = deferred<typeof before>();
      client.setQueryData(options.queryKey, before);
      const pending = client.fetchQuery({
        ...options,
        queryFn: () => response.promise,
      });
      client.setQueryData<typeof before>(options.queryKey, (current) =>
        reconcileBotStatuses(current, [stopped], false),
      );
      response.resolve(before);
      yield* Effect.promise(() => pending);
      const result = client.getQueryData<typeof before>(options.queryKey);
      assert.deepEqual(result?.bots[0]?.status, stopped);
      assert.equal(result.bots[0].isOnline, false);
      assert.equal(result.bots[0].pingMs, undefined);

      const fresh = create(BotListResponseSchema, {
        bots: [
          {
            profileId: "bot",
            isOnline: true,
            status: create(BotStatusSchema, {
              profileId: "bot",
              desiredState: BotDesiredState.RUNNING,
              runtimeState: BotRuntimeState.RUNNING,
              updatedAt: { seconds: 6n, nanos: 0 },
            }),
            pingMs: 12,
          },
          { profileId: "new-bot" },
        ],
      });
      yield* Effect.promise(() =>
        client.fetchQuery({
          ...options,
          queryFn: () => runTestPromise(Effect.succeed(fresh)),
        }),
      );
      assert.deepEqual(client.getQueryData(options.queryKey), fresh);
    }),
);
