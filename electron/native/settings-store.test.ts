import assert from "node:assert/strict";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Path, Schema } from "effect";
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
const tempDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped({ prefix: "sf-settings-" });
});

effectTest(
  "window settings preserve legacy values and survive write and reopen",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* tempDirectory;
      const legacy = {
        window: { height: 768, isMaximized: true, width: 1024 },
      };
      const legacyText = yield* encodeJson(legacy);
      yield* fs.writeFileString(
        path.join(cwd, "window-state.json"),
        legacyText,
      );
      const store = new Store({ cwd, name: "window-state", defaults });
      assert.deepEqual(store.get("window"), legacy.window);
      const updated = { height: 900, isMaximized: false, width: 1440 };
      store.set("window", updated);
      const reopened = new Store({ cwd, name: "window-state", defaults });
      assert.deepEqual(reopened.get("window"), updated);
      const text = yield* fs.readFileString(store.path);
      const stored = yield* decodeStoredWindow(text);
      assert.deepEqual(stored.window, updated);
    }),
  { layer: NodeServices.layer },
);

effectTest(
  "a new settings file gets defaults and malformed data is not overwritten",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* tempDirectory;
      const store = new Store({ cwd, name: "window-state", defaults });
      assert.deepEqual(store.get("window"), defaults.window);
      yield* fs.writeFileString(store.path, "{invalid");
      assert.throws(
        () => new Store({ cwd, name: "window-state", defaults }),
        SyntaxError,
      );
      const text = yield* fs.readFileString(store.path);
      assert.equal(text, "{invalid");
    }),
  { layer: NodeServices.layer },
);
