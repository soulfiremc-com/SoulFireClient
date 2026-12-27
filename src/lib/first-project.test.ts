import { blockedStorage } from "@/tests/blocked-storage";
import { expect, test } from "bun:test";
import {
  firstProjectStorageKey,
  recentProjectKey,
  rememberProject,
  recentProject,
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
  expect(hasCreatedFirstProject(blockedStorage, "key")).toBe(true);
});

test("resume only shows the last accessible project on the signed-in installation", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const key = recentProjectKey("installation", "one", false);
  const projects = [{ id: "a" }, { id: "b" }];
  rememberProject(storage, key, "a");
  rememberProject(storage, key, "b");
  expect(recentProject(storage, key, projects)).toEqual({
    project: { id: "b" },
    sdk: false,
  });
  expect(recentProject(storage, key, [{ id: "a" }])).toBeUndefined();
  expect(
    recentProject(
      storage,
      recentProjectKey("installation", "two", false),
      projects,
    ),
  ).toBeUndefined();
  expect(
    recentProject(storage, recentProjectKey("other", "one", false), projects),
  ).toBeUndefined();
  expect(recentProjectKey("installation", "one", true)).toBeUndefined();
  expect(recentProjectKey(undefined, "one", false)).toBeUndefined();
  rememberProject(blockedStorage, key, "a");
  expect(recentProject(blockedStorage, key, projects)).toBeUndefined();
});

test("resume returns to the SDK only for an accessible project last opened there", () => {
  const key = recentProjectKey("installation", "one", false);
  const projects = [{ id: "a" }, { id: "b" }];
  let value = "a";
  const storage = {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
  // Older clients saved just the project ID.
  expect(recentProject(storage, key, projects)).toEqual({
    project: { id: "a" },
    sdk: false,
  });
  rememberProject(storage, key, "b", true);
  expect(recentProject(storage, key, projects)).toEqual({
    project: { id: "b" },
    sdk: true,
  });
  expect(recentProject(storage, key, [{ id: "a" }])).toBeUndefined();
  rememberProject(storage, key, "b", false);
  expect(recentProject(storage, key, projects)).toEqual({
    project: { id: "b" },
    sdk: false,
  });
  value = "/instance/b/sdk";
  expect(recentProject(storage, key, projects)).toBeUndefined();
});
