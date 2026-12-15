import { expect, test } from "bun:test";
import {
  buildWelcomePlan,
  getWelcomeSteps,
  markWelcomeCompleted,
  parseMinecraftAddress,
  parseWelcomeBotCount,
  shouldShowWelcome,
  welcomeDestination,
} from "./welcome";
import { getWelcomeSetupStages } from "./welcome-setup";

import { Record as Rec } from "effect";

function storage(values: Record<string, string> = {}) {
  const map = new Map(Rec.toEntries(values));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

const firstLaunch = {
  desktop: true,
  demo: false,
  authenticated: false,
  configure: false,
};

test("a first launch of the desktop app opens the welcome page", () => {
  expect(shouldShowWelcome({ ...firstLaunch, storage: storage() })).toBe(true);
});

test("people who already set up SoulFire keep the launcher", () => {
  for (const override of [
    { desktop: false },
    { demo: true },
    { authenticated: true },
    { configure: true },
  ]) {
    expect(
      shouldShowWelcome({ ...firstLaunch, ...override, storage: storage() }),
    ).toBe(false);
  }
  // Launcher settings show the app was used before this release.
  expect(
    shouldShowWelcome({
      ...firstLaunch,
      storage: storage({ "auto-start-integrated-server": "false" }),
    }),
  ).toBe(false);
});

test("finishing or skipping the welcome page hides it for good", () => {
  for (const outcome of ["finished", "skipped"] as const) {
    const values = storage();
    markWelcomeCompleted(values, outcome);
    expect(shouldShowWelcome({ ...firstLaunch, storage: values })).toBe(false);
  }
});

test("unreadable storage never traps people on the welcome page", () => {
  const blocked = {
    getItem: () => {
      // oxlint-disable-next-line effect-native/no-throw -- Simulate a synchronous browser storage exception in the fallback test.
      throw new Error("SecurityError");
    },
  };
  expect(shouldShowWelcome({ ...firstLaunch, storage: blocked })).toBe(false);
});

test("server addresses accept hosts and ports", () => {
  expect(parseMinecraftAddress("  play.example.com ")).toBe("play.example.com");
  expect(parseMinecraftAddress("127.0.0.1:25565")).toBe("127.0.0.1:25565");
  for (const invalid of [
    "",
    "   ",
    "play example.com",
    "https://play.example.com",
    "host:",
    ":25565",
    "host:0",
    "host:70000",
  ]) {
    expect(parseMinecraftAddress(invalid)).toBeNull();
  }
});

test("bot counts are whole numbers in range", () => {
  expect(parseWelcomeBotCount("10")).toBe(10);
  for (const invalid of ["0", "-1", "2.5", "abc", "501", ""]) {
    expect(parseWelcomeBotCount(invalid)).toBeNull();
  }
});

test("developers skip the server and account questions", () => {
  expect(getWelcomeSteps("build")).toEqual(["goal", "review"]);
  expect(getWelcomeSteps("test")).toEqual([
    "goal",
    "server",
    "accounts",
    "review",
  ]);
});

test("offline accounts start bots, Microsoft accounts open the accounts page", () => {
  const offline = buildWelcomePlan({
    goal: "test",
    address: "127.0.0.1:25565",
    accounts: "offline",
    botCount: 10,
  });
  expect(getWelcomeSetupStages(offline)).toEqual([
    "project",
    "server",
    "accounts",
    "bots",
  ]);
  expect(welcomeDestination(offline)).toBe("overview");

  const microsoft = buildWelcomePlan({
    goal: "automate",
    address: "play.example.com",
    accounts: "microsoft",
    botCount: 3,
  });
  expect(microsoft.botCount).toBe(0);
  expect(getWelcomeSetupStages(microsoft)).toEqual(["project", "server"]);
  expect(welcomeDestination(microsoft)).toBe("accounts");

  const build = buildWelcomePlan({
    goal: "build",
    address: "ignored",
    accounts: "offline",
    botCount: 5,
  });
  expect(getWelcomeSetupStages(build)).toEqual(["project"]);
  expect(welcomeDestination(build)).toBe("sdk");
});
