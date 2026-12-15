import assert from "node:assert/strict";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Path } from "effect";
import { build } from "vite";
import { effectTest } from "@/tests/effect-test";

effectTest(
  "Electron preload bundle exposes the explicit bridge and no legacy desktop RPC bus",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repoRoot = path.dirname(import.meta.dirname);
      // Bundle only the preload entry. A full app build is slow and would
      // overwrite the dist folders.
      const outDir = yield* fs.makeTempDirectoryScoped({
        prefix: "soulfire-preload-",
      });
      yield* Effect.promise(() =>
        build({
          configFile: false,
          root: repoRoot,
          logLevel: "silent",
          build: {
            outDir,
            emptyOutDir: false,
            minify: false,
            lib: {
              entry: path.join(repoRoot, "electron/preload.ts"),
              formats: ["es"],
              fileName: () => "preload.mjs",
            },
            rolldownOptions: { external: ["electron"] },
          },
        }),
      );

      const preloadBundle = yield* fs.readFileString(
        path.join(outDir, "preload.mjs"),
      );

      assert.match(preloadBundle, /soulfireElectron/u);
      assert.doesNotMatch(preloadBundle, /desktop:call/u);
      assert.doesNotMatch(preloadBundle, /desktop:emit/u);
      assert.doesNotMatch(preloadBundle, /sendSync\(/u);
    }),
  { timeout: 60_000, layer: NodeServices.layer },
);
