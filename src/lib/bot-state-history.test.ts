import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import {
  BotConnectionPhase,
  BotDesiredState,
  BotListEntrySchema,
  BotRuntimeState,
} from "@/generated/soulfire/bot_pb";
import { advanceBotHistory, EMPTY_BOT_HISTORY } from "./bot-state-history.ts";

const MINUTE = 60_000;
const NOW = 100 * MINUTE;

function bot(
  runtimeState: BotRuntimeState,
  options: { online?: boolean; error?: string; updatedAt?: number } = {},
) {
  return create(BotListEntrySchema, {
    profileId: "bot",
    isOnline: options.online ?? false,
    connectionPhase: options.online
      ? BotConnectionPhase.SPAWNED
      : BotConnectionPhase.DISCONNECTED,
    status: {
      profileId: "bot",
      desiredState: BotDesiredState.RUNNING,
      runtimeState,
      lastError: options.error,
      updatedAt:
        options.updatedAt === undefined
          ? undefined
          : create(TimestampSchema, {
              seconds: BigInt(Math.floor(options.updatedAt / 1000)),
            }),
    },
  });
}

test("starts a new bot at its server change time inside the window", () => {
  const history = advanceBotHistory(
    EMPTY_BOT_HISTORY,
    [bot(BotRuntimeState.RUNNING, { online: true, updatedAt: NOW - MINUTE })],
    NOW,
  );
  assert.deepEqual(history.bots.get("bot"), [
    { state: "connected", start: NOW - MINUTE, end: null, error: undefined },
  ]);
  assert.equal(history.now, NOW);
});

test("starts at the window edge when the change is older", () => {
  const history = advanceBotHistory(
    EMPTY_BOT_HISTORY,
    [bot(BotRuntimeState.RUNNING, { online: true, updatedAt: 0 })],
    NOW,
  );
  assert.equal(history.bots.get("bot")?.[0]?.start, NOW - 30 * MINUTE);
});

test("closes the old segment when the state changes", () => {
  const first = advanceBotHistory(
    EMPTY_BOT_HISTORY,
    [bot(BotRuntimeState.RUNNING, { online: true })],
    NOW,
  );
  const second = advanceBotHistory(
    first,
    [bot(BotRuntimeState.RETRYING, { error: " Connection refused " })],
    NOW + MINUTE,
  );
  assert.deepEqual(second.bots.get("bot"), [
    {
      state: "connected",
      start: NOW - 30 * MINUTE,
      end: NOW + MINUTE,
      error: undefined,
    },
    {
      state: "retrying",
      start: NOW + MINUTE,
      end: null,
      error: "Connection refused",
    },
  ]);
});

test("keeps one segment while the state stays the same", () => {
  const first = advanceBotHistory(
    EMPTY_BOT_HISTORY,
    [bot(BotRuntimeState.FAILED, { error: "a" })],
    NOW,
  );
  const second = advanceBotHistory(
    first,
    [bot(BotRuntimeState.FAILED, { error: "b" })],
    NOW + MINUTE,
  );
  assert.equal(second.bots.get("bot")?.length, 1);
  assert.equal(second.bots.get("bot")?.[0]?.error, "b");
});

test("drops segments that ended before the window", () => {
  const first = advanceBotHistory(
    EMPTY_BOT_HISTORY,
    [bot(BotRuntimeState.FAILED)],
    NOW,
  );
  const second = advanceBotHistory(
    first,
    [bot(BotRuntimeState.RUNNING, { online: true })],
    NOW + MINUTE,
  );
  const third = advanceBotHistory(
    second,
    [bot(BotRuntimeState.RUNNING, { online: true })],
    NOW + 40 * MINUTE,
  );
  assert.deepEqual(
    third.bots.get("bot")?.map((segment) => segment.state),
    ["connected"],
  );
});

test("forgets bots that are no longer listed", () => {
  const first = advanceBotHistory(
    EMPTY_BOT_HISTORY,
    [bot(BotRuntimeState.RUNNING, { online: true })],
    NOW,
  );
  assert.equal(advanceBotHistory(first, [], NOW + MINUTE).bots.size, 0);
});

test("the fleet timeline records the handshake separately from the player's first spawn", () => {
  const joining = bot(BotRuntimeState.RUNNING, { online: true });
  joining.connectionPhase = BotConnectionPhase.CONNECTING;
  const history = advanceBotHistory(EMPTY_BOT_HISTORY, [joining], NOW);
  const ready = advanceBotHistory(
    history,
    [bot(BotRuntimeState.RUNNING, { online: true })],
    NOW + MINUTE,
  );
  assert.deepEqual(
    ready.bots.get("bot")?.map((segment) => segment.state),
    ["starting", "connected"],
  );
});
