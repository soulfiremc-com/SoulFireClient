import assert from "node:assert/strict";
import { Effect } from "effect";
import { changeLanguage, init } from "i18next";
import {
  formatBytes,
  formatBytesPerSecond,
  formatCompactNumber,
  formatDate,
  formatMegabytes,
  formatMilliseconds,
  formatNumber,
  formatPercent,
} from "@/lib/format.ts";
import { effectTest } from "@/tests/effect-test";
import { localDate } from "@/tests/local-date";

const withLanguage = (language: string, run: () => void) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => init({ lng: language, resources: {} }));
    yield* Effect.promise(() => changeLanguage(language));
    run();
  });

effectTest("formats sizes and counts in the active language", () =>
  withLanguage("de-DE", () => {
    assert.equal(formatBytesPerSecond(1536), "1,5 kB/s");
    assert.equal(formatMegabytes(2048), "2.048 MB");
    assert.equal(formatCompactNumber(1500), "1500");
    assert.equal(formatDate(localDate(2026, 1, 5)), "5. Januar 2026");
  }),
);

effectTest("English variant locales use English formats", () =>
  withLanguage("en-PT", () => {
    assert.equal(formatBytesPerSecond(1536), "1.5 kB/s");
    assert.equal(formatCompactNumber(1500), "1.5K");
    assert.equal(formatDate(localDate(2026, 1, 5)), "January 5, 2026");
  }),
);

effectTest("byte sizes use decimal units that match the kB and MB labels", () =>
  withLanguage("en-US", () => {
    assert.equal(formatBytes(999), "999 byte");
    assert.equal(formatBytes(1500), "1.5 kB");
    assert.equal(formatBytesPerSecond(2_500_000), "2.5 MB/s");
  }),
);

effectTest("durations and percentages follow the active language", () =>
  Effect.gen(function* () {
    yield* withLanguage("de-DE", () => {
      assert.equal(formatMilliseconds(12.5, 1), "12,5 ms");
      assert.equal(formatPercent(42.5, 1), "42,5\u00A0%");
    });
    yield* withLanguage("en-US", () => {
      assert.equal(formatPercent(42.5, 1), "42.5%");
    });
  }),
);

effectTest("cached formatters switch with the language", () =>
  Effect.gen(function* () {
    yield* withLanguage("en-US", () => {
      assert.equal(formatNumber(1234.5), "1,234.5");
    });
    yield* withLanguage("de-DE", () => {
      assert.equal(formatNumber(1234.5), "1.234,5");
    });
  }),
);
