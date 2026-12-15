import assert from "node:assert/strict";
import { test } from "node:test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Path } from "effect";
import { getPseudoLocale } from "@/lib/intl-locale.ts";
import { getLanguageFlag } from "@/lib/language-flags.ts";
import { effectTest } from "@/tests/effect-test";

effectTest(
  "every translated locale has a flag in the language menu",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* path.fromFileUrl(
        new URL("../../locales", import.meta.url),
      );
      const entries = yield* fs.readDirectoryEntries(directory);
      const locales = entries
        .filter((entry) => entry.type === "Directory")
        .map((entry) => entry.name)
        // Pseudo-locales show an emoji instead of a country flag.
        .filter((locale) => !getPseudoLocale(locale));

      const missing = locales.filter((locale) => !getLanguageFlag(locale));
      assert.deepEqual(missing, []);
    }),
  { layer: NodeServices.layer },
);

test("locales without a region have no flag", () => {
  assert.equal(getLanguageFlag("en"), undefined);
});
