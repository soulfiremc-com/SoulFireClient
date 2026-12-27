import { Option } from "effect";
import type { BotListEntry } from "@/generated/soulfire/bot_pb";
import { groupBotFailures, isBotSpawned } from "./bot-fleet";

export function firstBotResult(bots: readonly BotListEntry[]) {
  const connected = bots.find((bot) => isBotSpawned(bot));
  return {
    connected,
    failure: connected ? undefined : groupBotFailures(bots)[0],
  };
}

export type FirstBotSetupStep = "server" | "accounts" | "start";

const DISMISSED_PREFIX = "first-bot-setup-dismissed:";

const STARTED_PREFIX = "first-bot-setup-started:";

// Blocked site data makes storage throw. The guide then forgets its state
// instead of breaking the project overview.
function readFlag(key: string): boolean {
  return Option.getOrElse(
    Option.liftThrowable(() => localStorage.getItem(key) === "true")(),
    () => false,
  );
}

function writeFlag(key: string): void {
  // The guide state lasts for this page view only.
  Option.liftThrowable(() => {
    localStorage.setItem(key, "true");
  })();
}

export function isFirstBotSetupDismissed(instanceId: string): boolean {
  return readFlag(DISMISSED_PREFIX + instanceId);
}

export function dismissFirstBotSetup(instanceId: string): void {
  writeFlag(DISMISSED_PREFIX + instanceId);
}

/** Remembers an open guide while the user adds accounts on another page. */
export function isFirstBotSetupStarted(instanceId: string): boolean {
  return readFlag(STARTED_PREFIX + instanceId);
}

export function markFirstBotSetupStarted(instanceId: string): void {
  writeFlag(STARTED_PREFIX + instanceId);
}

/**
 * An instance gets the guide when it has no accounts, and keeps it until a bot
 * runs. An existing instance whose bots are stopped goes to the normal overview.
 */
export function shouldShowFirstBotSetup(input: {
  accountCount: number;
  desiredCount: number;
  onlineCount: number;
  dismissed: boolean;
  started: boolean;
}): boolean {
  if (input.dismissed) return false;
  if (input.desiredCount > 0 || input.onlineCount > 0) return false;
  return input.accountCount === 0 || input.started;
}

/** A returning user may have picked the default local address on purpose. */
export function getFirstBotSetupState(input: {
  address: string;
  defaultAddress: string;
  accountCount: number;
}): {
  done: Record<FirstBotSetupStep, boolean>;
  nextStep: FirstBotSetupStep;
} {
  const done: Record<FirstBotSetupStep, boolean> = {
    server:
      input.address.trim() !== "" &&
      (input.address !== input.defaultAddress || input.accountCount > 0),
    accounts: input.accountCount > 0,
    start: false,
  };
  return {
    done,
    nextStep: !done.server ? "server" : !done.accounts ? "accounts" : "start",
  };
}
