import assert from "node:assert/strict";
import { test } from "node:test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Path } from "effect";
import {
  getLoadedDateFnsLocale,
  isDateFnsLocaleLoaded,
  loadDateFnsLocale,
} from "@/lib/date-fns-locale.ts";
import { effectTest } from "@/tests/effect-test";

const appLocales = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* path.fromFileUrl(
    new URL("../../locales", import.meta.url),
  );
  const entries = yield* fs.readDirectoryEntries(directory);
  return entries
    .filter((entry) => entry.type === "Directory")
    .map((entry) => entry.name);
});

// These locales are English variants without their own date-fns locale.
const englishLocales = new Set(["en-US", "en-PT", "en-UD", "lol-US"]);

effectTest(
  "concurrent consumers share the locale and inherited names fall back to English",
  () =>
    Effect.gen(function* () {
      const [left, right] = yield* Effect.all(
        [loadDateFnsLocale("de-DE"), loadDateFnsLocale("de-DE")],
        { concurrency: 2 },
      );
      assert.equal(left, right);
      const fallback = yield* loadDateFnsLocale("constructor");
      assert.equal(fallback.code, "en-US");
    }),
);

effectTest(
  "every translated app locale loads a matching date-fns locale",
  () =>
    Effect.gen(function* () {
      for (const appLocale of yield* appLocales) {
        const locale = yield* loadDateFnsLocale(appLocale);
        if (englishLocales.has(appLocale)) {
          assert.equal(locale.code, "en-US", appLocale);
          continue;
        }

        const [language] = appLocale.split("-");
        assert.ok(
          locale.code === appLocale || locale.code === language,
          `${appLocale} resolved to ${locale.code}`,
        );
      }
    }),
  { layer: NodeServices.layer },
);

effectTest("regional Chinese and Portuguese locales keep their region", () =>
  Effect.gen(function* () {
    const taiwan = yield* loadDateFnsLocale("zh-TW");
    assert.equal(taiwan.code, "zh-TW");
    const brazil = yield* loadDateFnsLocale("pt-BR");
    assert.equal(brazil.code, "pt-BR");
  }),
);

effectTest("a loaded locale is available synchronously", () =>
  Effect.gen(function* () {
    yield* loadDateFnsLocale("de-DE");
    assert.ok(isDateFnsLocaleLoaded("de-DE"));
    assert.equal(getLoadedDateFnsLocale("de-DE").code, "de");
  }),
);

test("unknown languages fall back to English without loading", () => {
  assert.ok(isDateFnsLocaleLoaded("xx-XX"));
  assert.equal(getLoadedDateFnsLocale("xx-XX").code, "en-US");
});
