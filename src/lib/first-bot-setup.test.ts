import { create } from "@bufbuild/protobuf";
import {
  BotConnectionPhase,
  BotListEntrySchema,
  BotRuntimeState,
} from "@/generated/soulfire/bot_pb";
import { blockedStorage } from "@/tests/blocked-storage";
import assert from "node:assert/strict";
import { test, onTestFinished } from "bun:test";
import {
  dismissFirstBotSetup,
  firstBotResult,
  getFirstBotSetupState,
  isFirstBotSetupDismissed,
  isFirstBotSetupStarted,
  markFirstBotSetupStarted,
  shouldShowFirstBotSetup,
} from "./first-bot-setup.ts";

const base = {
  address: "127.0.0.1:25565",
  defaultAddress: "127.0.0.1:25565",
  accountCount: 0,
};

test("a new instance starts at the Minecraft server step", () => {
  assert.equal(getFirstBotSetupState(base).nextStep, "server");
});

test("steps advance as the instance gets configured", () => {
  const address = "play.example.test";
  assert.equal(
    getFirstBotSetupState({ ...base, address }).nextStep,
    "accounts",
  );
  assert.equal(
    getFirstBotSetupState({ ...base, address, accountCount: 1 }).nextStep,
    "start",
  );
});

test("returning from account setup keeps a local test address and opens the review", () => {
  assert.equal(
    getFirstBotSetupState({ ...base, accountCount: 1 }).nextStep,
    "start",
  );
  assert.equal(
    getFirstBotSetupState({ ...base, address: "   ", accountCount: 1 })
      .nextStep,
    "server",
  );
});

test("the guide shows for new instances and leaves once a bot runs", () => {
  const input = {
    accountCount: 0,
    desiredCount: 0,
    onlineCount: 0,
    dismissed: false,
    started: false,
  };
  assert.equal(shouldShowFirstBotSetup(input), true);
  assert.equal(shouldShowFirstBotSetup({ ...input, desiredCount: 1 }), false);
  assert.equal(shouldShowFirstBotSetup({ ...input, onlineCount: 1 }), false);
  assert.equal(shouldShowFirstBotSetup({ ...input, dismissed: true }), false);
});

test("existing instances with stopped bots keep the normal overview", () => {
  const input = {
    accountCount: 12,
    desiredCount: 0,
    onlineCount: 0,
    dismissed: false,
    started: false,
  };
  assert.equal(shouldShowFirstBotSetup(input), false);
  assert.equal(shouldShowFirstBotSetup({ ...input, started: true }), true);
});

test("blocked storage does not break the guide", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: blockedStorage,
  });
  onTestFinished(() => {
    if (original) {
      Object.defineProperty(globalThis, "localStorage", original);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  assert.doesNotThrow(() => {
    dismissFirstBotSetup("instance");
    markFirstBotSetupStarted("instance");
  });
  assert.equal(isFirstBotSetupDismissed("instance"), false);
  assert.equal(isFirstBotSetupStarted("instance"), false);
});

test("both first-bot views wait for spawn and prefer a real join to an earlier failure", () => {
  const connecting = create(BotListEntrySchema, {
    profileId: "new",
    isOnline: true,
    connectionPhase: BotConnectionPhase.CONNECTING,
  });
  const failed = create(BotListEntrySchema, {
    profileId: "old",
    status: {
      runtimeState: BotRuntimeState.FAILED,
      lastError: "Outdated client",
    },
  });
  assert.equal(firstBotResult([connecting]).connected, undefined);
  assert.equal(firstBotResult([failed, connecting]).failure?.kind, "version");
  connecting.connectionPhase = BotConnectionPhase.SPAWNED;
  const joined = firstBotResult([failed, connecting]);
  assert.equal(joined.connected?.profileId, "new");
  assert.equal(joined.failure, undefined);
});
