import assert from "node:assert/strict";
import { Effect, FileSystem, Path } from "effect";
import { effectTest } from "@/tests/effect-test";
import { resolveAppProtocolPath } from "./app-protocol";
import { mainProcessLayer } from "./native/integrated-server-process";

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({
    prefix: "soulfire-protocol-",
  });
  const distRoot = path.join(directory, "dist");
  yield* fs.makeDirectory(path.join(distRoot, "assets"), { recursive: true });
  yield* fs.writeFileString(
    path.join(distRoot, "index.html"),
    "<!doctype html>",
  );
  yield* fs.writeFileString(path.join(distRoot, "assets", "app file.js"), "");
  // A sibling with the same prefix as the root must stay unreachable.
  yield* fs.makeDirectory(`${distRoot}-secret`);
  yield* fs.writeFileString(
    path.join(`${distRoot}-secret`, "key.txt"),
    "secret",
  );
  yield* fs.writeFileString(path.join(directory, "secret.txt"), "secret");
  return distRoot;
});

effectTest(
  "build files and app routes resolve inside the dist directory",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const distRoot = yield* setup;
      const index = path.join(distRoot, "index.html");
      const root = yield* resolveAppProtocolPath("app://soulfire/", distRoot);
      assert.equal(root, index);
      const route = yield* resolveAppProtocolPath(
        "app://soulfire/instance/abc/scripts",
        distRoot,
      );
      assert.equal(route, index);
      const asset = yield* resolveAppProtocolPath(
        "app://soulfire/assets/app%20file.js",
        distRoot,
      );
      assert.equal(asset, path.join(distRoot, "assets", "app file.js"));
      const missing = yield* resolveAppProtocolPath(
        "app://soulfire/assets/missing.js",
        distRoot,
      );
      assert.equal(missing, null);
    }),
  { layer: mainProcessLayer },
);

effectTest(
  "traversal, malformed escapes, and other origins are not served",
  () =>
    Effect.gen(function* () {
      const distRoot = yield* setup;
      for (const url of [
        "app://soulfire/../secret.txt",
        "app://soulfire/%2e%2e/secret.txt",
        "app://soulfire/assets/..%2f..%2fsecret.txt",
        "app://soulfire/assets/..%5c..%5csecret.txt",
        "app://soulfire/..%2fdist-secret%2fkey.txt",
        "app://soulfire/%E0%A4%A.js",
        "app://soulfire/%.js",
        "app://evil/index.html",
        "http://soulfire/index.html",
        "file:///etc/passwd",
        // oxlint-disable-next-line eslint/no-script-url -- Verify that script URLs are rejected.
        "javascript:alert(1)",
        "not a url",
      ]) {
        const resolved = yield* resolveAppProtocolPath(url, distRoot);
        assert.equal(resolved, null, url);
      }
    }),
  { layer: mainProcessLayer },
);
