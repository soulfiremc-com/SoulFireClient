import assert from "node:assert/strict";
import { createInstance } from "i18next";
import { Effect } from "effect";
import { CountFormatter } from "@/lib/i18n-formatter.ts";
import { effectTest } from "@/tests/effect-test";

const translator = (lng: string) =>
  Effect.gen(function* () {
    const i18n = createInstance();
    yield* Effect.promise(() =>
      i18n.use(new CountFormatter()).init({
        lng,
        resources: {
          [lng]: {
            translation: {
              imported_one: "Imported {{count}} proxy",
              imported_other: "Imported {{count}} proxies",
              progress: "{{checked}}/{{total}}",
              port: "Default: {{value}}",
              coordinates: "{{x}}, {{y}}",
              ratio: "{{count}} of {{name}}",
              explicit: "{{value, number}}",
            },
          },
        },
        interpolation: { escapeValue: false, alwaysFormat: true },
      }),
    );
    return i18n.t.bind(i18n);
  });

effectTest("groups the digits of counts in the active language", () =>
  Effect.gen(function* () {
    const en = yield* translator("en-US");
    assert.equal(en("imported", { count: 12_000 }), "Imported 12,000 proxies");
    assert.equal(en("imported", { count: 1 }), "Imported 1 proxy");
    assert.equal(
      en("progress", { checked: 1500, total: 20_000 }),
      "1,500/20,000",
    );

    const de = yield* translator("de-DE");
    assert.equal(de("imported", { count: 12_000 }), "Imported 12.000 proxies");
  }),
);

effectTest("English variant locales group digits like en-US", () =>
  Effect.gen(function* () {
    const pirate = yield* translator("en-PT");
    assert.equal(
      pirate("imported", { count: 12_000 }),
      "Imported 12,000 proxies",
    );
  }),
);

effectTest("leaves values that are not counts as written", () =>
  Effect.gen(function* () {
    const en = yield* translator("en-US");
    assert.equal(en("port", { value: 25_565 }), "Default: 25565");
    assert.equal(en("coordinates", { x: -12_000, y: 64 }), "-12000, 64");
    assert.equal(en("ratio", { count: "1234", name: "x" }), "1234 of x");
    assert.equal(en("imported", { count: 2.5 }), "Imported 2.5 proxies");
  }),
);

effectTest("formats placeholders with an explicit number format", () =>
  Effect.gen(function* () {
    const en = yield* translator("en-US");
    assert.equal(en("explicit", { value: 25_565 }), "25,565");
  }),
);
