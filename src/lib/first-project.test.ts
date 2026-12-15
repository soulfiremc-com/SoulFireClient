import { expect, test } from "bun:test";
import {
  firstProjectStorageKey,
  hasCreatedFirstProject,
  markFirstProjectCreated,
  shouldCreateFirstProject,
} from "./first-project";

const newLocalServer = {
  serverType: "integrated",
  instanceCount: 0,
  canCreate: true,
  demo: false,
  alreadyCreated: false,
} as const;

test("a new local server gets its first project", () => {
  expect(shouldCreateFirstProject(newLocalServer)).toBe(true);
});

test("no project is created where the user did not ask for one", () => {
  for (const override of [
    { serverType: "dedicated" },
    { serverType: null },
    { instanceCount: 1 },
    { canCreate: false },
    { demo: true },
    { alreadyCreated: true },
  ] as const) {
    expect(shouldCreateFirstProject({ ...newLocalServer, ...override })).toBe(
      false,
    );
  }
});

test("the flag is kept per server installation and user", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const first = firstProjectStorageKey("install-a", "user-1");
  markFirstProjectCreated(storage, first);

  expect(hasCreatedFirstProject(storage, first)).toBe(true);
  expect(
    hasCreatedFirstProject(
      storage,
      firstProjectStorageKey("install-b", "user-1"),
    ),
  ).toBe(false);
  expect(
    hasCreatedFirstProject(
      storage,
      firstProjectStorageKey("install-a", "user-2"),
    ),
  ).toBe(false);
});

test("unreadable storage never creates a project", () => {
  const blocked = {
    getItem: () => {
      // oxlint-disable-next-line effect-native/no-throw -- Simulate a synchronous browser storage exception in the fallback test.
      throw new Error("SecurityError");
    },
  };
  expect(hasCreatedFirstProject(blocked, "key")).toBe(true);
});
