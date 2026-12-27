import { Option, Number as Num } from "effect";
import {
  AUTO_START_KEY,
  CUSTOM_JAR_ID_KEY,
  JAR_SOURCE_KEY,
  JVM_ARGS_KEY,
} from "@/components/launcher/integrated-settings.ts";

export const WELCOME_COMPLETED_KEY = "welcome-completed";

/** Settings that only exist after someone used the launcher. */
const LAUNCHER_HISTORY_KEYS = [
  AUTO_START_KEY,
  JAR_SOURCE_KEY,
  CUSTOM_JAR_ID_KEY,
  JVM_ARGS_KEY,
];

export type WelcomeGoal = "automate" | "test" | "build";
export type WelcomeAccounts = "offline" | "microsoft";
export type WelcomeStep = "goal" | "server" | "accounts" | "review";

/** The steps for a goal. Developers only need a project for the SDK. */
export function getWelcomeSteps(goal: WelcomeGoal | null): WelcomeStep[] {
  return goal === "build"
    ? ["goal", "review"]
    : ["goal", "server", "accounts", "review"];
}

/** One bot shows automation working. A stress test needs a crowd. */
export function defaultBotCount(goal: WelcomeGoal): number {
  return goal === "test" ? 10 : 1;
}

/** Stress tests mostly target your own server, which uses offline mode. */
export function defaultAccounts(goal: WelcomeGoal): WelcomeAccounts {
  return goal === "test" ? "offline" : "microsoft";
}

export const MAX_WELCOME_BOTS = 500;

export function parseWelcomeBotCount(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/u.test(trimmed)) return null;
  const count = Number(trimmed);
  return Num.between(count, { minimum: 1, maximum: MAX_WELCOME_BOTS })
    ? count
    : null;
}

/**
 * Accepts a host with an optional port, like `play.example.com` or
 * `127.0.0.1:25565`. Returns the trimmed address, or null if it cannot be one.
 */
export function parseMinecraftAddress(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || /\s|\/|^:|:$/u.test(trimmed)) return null;
  const port = /:(\d+)$/u.exec(trimmed)?.[1];
  if (
    port !== undefined &&
    !Num.between(Number(port), { minimum: 1, maximum: 65_535 })
  ) {
    return null;
  }
  return trimmed;
}

/**
 * New desktop users get the welcome page. Anyone who signed in, finished or
 * skipped it, or already used the launcher keeps the launcher.
 */
export function shouldShowWelcome(input: {
  desktop: boolean;
  demo: boolean;
  authenticated: boolean;
  configure: boolean;
  storage: Pick<Storage, "getItem">;
}): boolean {
  if (!input.desktop || input.demo || input.authenticated || input.configure) {
    return false;
  }
  // Without readable storage the page would return on every start.
  return Option.getOrElse(
    Option.liftThrowable(() => {
      if (input.storage.getItem(WELCOME_COMPLETED_KEY) !== null) return false;
      return LAUNCHER_HISTORY_KEYS.every(
        (key) => input.storage.getItem(key) === null,
      );
    })(),
    () => false,
  );
}

export function markWelcomeCompleted(
  storage: Pick<Storage, "setItem">,
  outcome: "finished" | "skipped" | "switched",
): void {
  // shouldShowWelcome treats unreadable storage as completed.
  Option.liftThrowable(() => {
    storage.setItem(WELCOME_COMPLETED_KEY, outcome);
  })();
}

export interface WelcomePlan {
  goal: WelcomeGoal;
  /** Null for developers, who start from the SDK page. */
  address: string | null;
  accounts: WelcomeAccounts | null;
  botCount: number;
}

export function buildWelcomePlan(input: {
  goal: WelcomeGoal;
  address: string;
  accounts: WelcomeAccounts;
  botCount: number;
}): WelcomePlan {
  if (input.goal === "build") {
    return { goal: "build", address: null, accounts: null, botCount: 0 };
  }
  return {
    goal: input.goal,
    address: parseMinecraftAddress(input.address),
    accounts: input.accounts,
    botCount: input.accounts === "offline" ? input.botCount : 0,
  };
}

/** Where the new project opens: running bots, accounts to add, or the SDK. */
export function welcomeDestination(
  plan: WelcomePlan,
): "overview" | "accounts" | "sdk" {
  if (plan.goal === "build") return "sdk";
  return plan.accounts === "offline" ? "overview" : "accounts";
}
