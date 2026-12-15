import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect, Schema } from "effect";
import Store from "electron-store";
import { effectTest } from "@/tests/effect-test";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeStoredWindow = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ window: Schema.Unknown })),
);

const defaults = {
  window: { height: 675, isMaximized: false, width: 1200 },
};

/** Makes a temporary directory that is removed when the test ends. */
const tempDirectory = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(path.join(tmpdir(), "sf-settings-"))),
  (directory) =>
    Effect.promise(() => rm(directory, { recursive: true, force: true })),
);

effectTest(
  "window settings preserve legacy values and survive write and reopen",
  () =>
    Effect.gen(function* () {
      const cwd = yield* tempDirectory;
      const legacy = {
        window: { height: 768, isMaximized: true, width: 1024 },
      };
      const legacyText = yield* encodeJson(legacy);
      yield* Effect.promise(() =>
        writeFile(path.join(cwd, "window-state.json"), legacyText),
      );
      const store = new Store({ cwd, name: "window-state", defaults });
      assert.deepEqual(store.get("window"), legacy.window);
      const updated = { height: 900, isMaximized: false, width: 1440 };
      store.set("window", updated);
      const reopened = new Store({ cwd, name: "window-state", defaults });
      assert.deepEqual(reopened.get("window"), updated);
      const text = yield* Effect.promise(() => readFile(store.path, "utf8"));
      const stored = yield* decodeStoredWindow(text);
      assert.deepEqual(stored.window, updated);
    }),
);

effectTest(
  "a new settings file gets defaults and malformed data is not overwritten",
  () =>
    Effect.gen(function* () {
      const cwd = yield* tempDirectory;
      const store = new Store({ cwd, name: "window-state", defaults });
      assert.deepEqual(store.get("window"), defaults.window);
      yield* Effect.promise(() => writeFile(store.path, "{invalid"));
      assert.throws(
        () => new Store({ cwd, name: "window-state", defaults }),
        SyntaxError,
      );
      const text = yield* Effect.promise(() => readFile(store.path, "utf8"));
      assert.equal(text, "{invalid");
    }),
);
