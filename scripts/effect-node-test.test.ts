import assert from "node:assert/strict";
import { Effect, FileSystem } from "effect";
import { effectNodeTest } from "./effect-node-test.ts";

let tempDirectory = "";

effectNodeTest("runs the body with the Node services in a scope", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    tempDirectory = yield* fs.makeTempDirectoryScoped();
    const exists = yield* fs.exists(tempDirectory);
    assert.equal(exists, true);
  }),
);

effectNodeTest("closes the scope when the body ends", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    assert.notEqual(tempDirectory, "");
    const exists = yield* fs.exists(tempDirectory);
    assert.equal(exists, false);
  }),
);
