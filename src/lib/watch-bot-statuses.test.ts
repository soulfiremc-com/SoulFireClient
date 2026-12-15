import assert from "node:assert/strict";
import { afterEach, beforeEach, jest } from "bun:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  Code,
  ConnectError,
  createRouterTransport,
  type Transport,
} from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Clock, Effect, Stream } from "effect";
import { AtomRegistry } from "effect/reactivity";
import {
  type BotListResponse,
  BotListResponseSchema,
  BotRuntimeState,
  BotService,
  type WatchBotStatusesResponseSchema,
} from "@/generated/soulfire/bot_pb";
import { botStatusWatchAtom } from "./watch-bot-statuses.ts";
import { advance } from "@/tests/fake-time";
import { deferred, untilAborted } from "@/tests/deferred";
import { effectTest } from "@/tests/effect-test";

const instanceId = "instance";

/** A query client that the test scope clears when the test ends. */
const makeQueryClient = Effect.acquireRelease(
  Effect.sync(() => new QueryClient()),
  (client) =>
    Effect.sync(() => {
      client.clear();
    }),
);

/**
 * Mounts the watch like a component would and returns its unmount, which the
 * test scope also calls when the test ends.
 */
const watchBotStatuses = (
  transport: Transport,
  queryClient: QueryClient,
  id: string,
) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      AtomRegistry.make().mount(botStatusWatchAtom(transport, queryClient, id)),
    ),
    (stop) => Effect.sync(stop),
  );

/** Emits nothing and ends when the effect does. */
const waitFor = (effect: Effect.Effect<unknown>) =>
  Stream.fromEffect(effect).pipe(Stream.drain);

/** Keeps a status stream open until the client cancels it. */
const untilCancelled = (signal: AbortSignal) =>
  waitFor(Effect.promise(() => untilAborted(signal)));

type StatusEvent = MessageInitShape<typeof WatchBotStatusesResponseSchema>;

/** Streams status events in order. */
const events = (...items: StatusEvent[]) => Stream.fromIterable(items);

function update(profileId: string): StatusEvent {
  return {
    event: {
      case: "update",
      value: { profileId, runtimeState: BotRuntimeState.RUNNING },
    },
  };
}

// Fake time keeps the reconnect and refresh delays exact on a slow runner.
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

effectTest(
  "a deleted instance refreshes its profile without reopening the status stream",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      const key = ["instance-info", instanceId];
      client.setQueryData(key, { id: instanceId });
      let attempts = 0;
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          watchBotStatuses() {
            attempts++;
            return Stream.toAsyncIterable(
              Stream.fail(new ConnectError("", Code.NotFound)),
            );
          },
        });
      });
      yield* watchBotStatuses(transport, client, instanceId);
      yield* advance(1200);
      assert.equal(attempts, 1);
      assert.equal(client.getQueryState(key)?.isInvalidated, true);
    }),
);

effectTest(
  "a transient failure reconnects and teardown cancels the live stream",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      let attempts = 0;
      let ended = false;
      const running = () =>
        client.getQueryData<BotListResponse>(["bot-status", instanceId])
          ?.bots[0]?.status?.runtimeState === BotRuntimeState.RUNNING;
      client.setQueryData(
        ["bot-status", instanceId],
        create(BotListResponseSchema, { bots: [{ profileId: "bot" }] }),
      );
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          watchBotStatuses(_request, context) {
            attempts++;
            if (attempts === 1)
              return Stream.toAsyncIterable(
                Stream.fail(new ConnectError("", Code.Unavailable)),
              );
            return events({
              event: {
                case: "snapshot",
                value: {
                  bots: [
                    { profileId: "bot", runtimeState: BotRuntimeState.RUNNING },
                  ],
                },
              },
            }).pipe(
              Stream.concat(untilCancelled(context.signal)),
              Stream.ensuring(
                Effect.sync(() => {
                  ended = true;
                }),
              ),
              Stream.toAsyncIterable,
            );
          },
        });
      });
      const stop = yield* watchBotStatuses(transport, client, instanceId);
      yield* advance(3000, running);
      assert.equal(attempts, 2);
      assert.equal(
        client.getQueryData<BotListResponse>(["bot-status", instanceId])
          ?.bots[0]?.profileId,
        "bot",
      );
      stop();
      yield* advance(1200);
      assert.equal(ended, true);
      assert.equal(attempts, 2);
    }),
);

effectTest(
  "stream reconnects after EOF, refreshes details, and stops on cleanup",
  () =>
    Effect.gen(function* () {
      let subscriptions = 0;
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          watchBotStatuses() {
            subscriptions++;
            return Stream.toAsyncIterable(events(update("bot")));
          },
        });
      });
      const cache = yield* makeQueryClient;
      const botKey = ["bot-status", instanceId];
      cache.setQueryData(
        botKey,
        create(BotListResponseSchema, {
          bots: [{ profileId: "bot", isOnline: false }],
        }),
      );
      cache.setQueryData(["instance-list"], { instances: [] });
      const stop = yield* watchBotStatuses(transport, cache, instanceId);
      yield* advance(2000, () => subscriptions === 2);
      assert.equal(subscriptions, 2);
      // The second stream's update replaces the cached list, and the
      // coalesced refresh marks it stale again 250 ms later.
      yield* advance(250);
      const bots = cache.getQueryData<BotListResponse>(botKey);
      assert.equal(
        bots?.bots[0]?.status?.runtimeState,
        BotRuntimeState.RUNNING,
      );
      assert.equal(bots.bots[0].isOnline, false);
      assert.equal(cache.getQueryState(botKey)?.isInvalidated, true);
      assert.equal(cache.getQueryState(["instance-list"])?.isInvalidated, true);
      stop();
      yield* advance(5000);
      assert.equal(subscriptions, 2);
    }),
);

effectTest(
  "status updates refresh the bot list, and only new bots refresh instance info",
  () =>
    Effect.gen(function* () {
      const cache = yield* makeQueryClient;
      const botKey = ["bot-status", instanceId];
      const infoKey = ["instance-info", instanceId];
      cache.setQueryData(
        botKey,
        create(BotListResponseSchema, { bots: [{ profileId: "known" }] }),
      );
      cache.setQueryData(infoKey, { id: instanceId });
      const joinReleased = deferred();
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          watchBotStatuses(_request, context) {
            return events(update("known")).pipe(
              Stream.concat(waitFor(joinReleased.await)),
              Stream.concat(events(update("joined"))),
              Stream.concat(untilCancelled(context.signal)),
              Stream.toAsyncIterable,
            );
          },
        });
      });
      yield* watchBotStatuses(transport, cache, instanceId);
      yield* advance(400);
      assert.equal(cache.getQueryState(botKey)?.isInvalidated, true);
      assert.equal(cache.getQueryState(infoKey)?.isInvalidated, false);
      joinReleased.resolve();
      yield* advance(400);
      assert.equal(cache.getQueryState(infoKey)?.isInvalidated, true);
    }),
);

effectTest(
  "cleanup cancels a pending fleet refresh as well as the live stream",
  () =>
    Effect.gen(function* () {
      const cache = yield* makeQueryClient;
      const key = ["instance-info", instanceId];
      cache.setQueryData(key, { id: instanceId });
      let updated = false;
      const isUpdated = () => updated;
      let ended = false;
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          watchBotStatuses(_request, context) {
            return events({
              event: { case: "removedBotId", value: "bot" },
            }).pipe(
              Stream.concat(
                waitFor(
                  Effect.sync(() => {
                    updated = true;
                  }),
                ),
              ),
              Stream.concat(untilCancelled(context.signal)),
              Stream.ensuring(
                Effect.sync(() => {
                  ended = true;
                }),
              ),
              Stream.toAsyncIterable,
            );
          },
        });
      });
      const stop = yield* watchBotStatuses(transport, cache, instanceId);
      yield* advance(1000, isUpdated);
      assert.equal(updated, true);
      stop();
      yield* advance(350);
      assert.equal(cache.getQueryState(key)?.isInvalidated, false);
      assert.equal(ended, true);
    }),
);

effectTest("permission and unsupported-stream failures never reconnect", () =>
  Effect.gen(function* () {
    const cache = yield* makeQueryClient;
    const attempts = new Map<Code, number>();
    for (const code of [
      Code.Unauthenticated,
      Code.PermissionDenied,
      Code.Unimplemented,
    ]) {
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          watchBotStatuses() {
            attempts.set(code, (attempts.get(code) ?? 0) + 1);
            return Stream.toAsyncIterable(
              Stream.fail(new ConnectError("Unavailable", code)),
            );
          },
        });
      });
      yield* watchBotStatuses(transport, cache, instanceId);
    }
    yield* advance(1150);
    for (const count of attempts.values()) assert.equal(count, 1);
    assert.equal(attempts.size, 3);
  }),
);

effectTest(
  "reconnects back off from one second and reset after a status event",
  () =>
    Effect.gen(function* () {
      const cache = yield* makeQueryClient;
      const attempts: number[] = [];
      const transport = createRouterTransport((router) => {
        router.service(BotService, {
          watchBotStatuses(_request, context) {
            return Stream.fromEffect(Clock.currentTimeMillis).pipe(
              Stream.flatMap((now) => {
                attempts.push(now);
                if (attempts.length === 3) return events(update("bot"));
                if (attempts.length < 5) {
                  return Stream.fail(new ConnectError("", Code.Unavailable));
                }
                return untilCancelled(context.signal);
              }),
              Stream.toAsyncIterable,
            );
          },
        });
      });
      yield* watchBotStatuses(transport, cache, instanceId);
      yield* advance(7000, () => attempts.length >= 5);
      const waits = attempts.slice(1).map((time, index) => {
        const previous = attempts[index] ?? time;
        return Math.round((time - previous) / 500) * 500;
      });
      // The event on the third stream resets the wait for its reconnect.
      assert.deepEqual(waits, [1000, 2000, 1000, 2000]);
    }),
);
