import assert from "node:assert/strict";
import * as NodeServices from "@effect/platform-node/NodeServices";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Path, Schema, Record as Rec } from "effect";
import { projectToolsEnv, runCommand } from "../src/tests/command.ts";
import { effectTest } from "../src/tests/effect-test.ts";

// Counts the exceptions to the shadcn lint rules. Each count may only go down.
// When you remove an exception, lower its baseline here in the same change.
const baseline = {
  shadcnOverrideFiles: 3,
  shadcnOverrideRules: 8,
  inlineStyleAllowEntries: 1,
  restyleContracts: 59,
  restyleContractEntries: 207,
  restyleContractCategories: 0,
  arbitraryValueAllowEntries: 0,
  unknownClassAllowEntries: 3,
  applyArbitraryValues: 0,
  applyRawColors: 0,
};

const requiredDeny = ["[*:*", "*-[*:*", "*:[*]:*", "*:*!"];
const categories = new Set([
  "color",
  "typography",
  "spacing",
  "shape",
  "effects",
  "motion",
]);

const strings = Schema.String.pipe(Schema.Array, Schema.optional);
const ruleOptionsSchema = Schema.Struct({
  allow: strings,
  deny: strings,
  contracts: Schema.Struct({
    pattern: Schema.String,
    allow: strings,
    deny: strings,
  }).pipe(Schema.Array, Schema.optional),
});
type RuleOptions = typeof ruleOptionsSchema.Type;
const ruleSettingSchema = Schema.Union([
  Schema.String,
  Schema.Tuple([Schema.String]),
  Schema.Tuple([Schema.String, ruleOptionsSchema]),
]);
const rulesSchema = Schema.Record(Schema.String, Schema.Unknown);
const configSchema = Schema.Struct({
  rules: rulesSchema,
  overrides: Schema.Struct({
    files: Schema.Array(Schema.String),
    rules: Schema.optional(rulesSchema),
  }).pipe(Schema.Array, Schema.optional),
});
type OxlintConfig = typeof configSchema.Type;
const decodeConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(configSchema),
);
const decodeRuleSetting = Schema.decodeUnknownEffect(ruleSettingSchema);
const noOptions: RuleOptions = {};

const project = fileURLToPath(new URL("../", import.meta.url));
const resolvedConfig = Effect.gen(function* () {
  // Oxlint runs with the project's tools first on the inherited PATH.
  const result = yield* runCommand("oxlint", ["--print-config"], {
    cwd: project,
    env: yield* projectToolsEnv(project),
  });
  assert.equal(result.status, 0, result.stderr);
  return yield* decodeConfig(result.stdout);
});

const optionsOf = Effect.fn("optionsOf")(function* (value: unknown) {
  if (value === undefined) return noOptions;
  const setting = yield* decodeRuleSetting(value);
  return typeof setting === "string" ? noOptions : (setting[1] ?? noOptions);
});

// The shadcn rules cannot see classes inside CSS `@apply`, so count those here.
const palette =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const rawColor = new RegExp(
  `^-?[a-z-]+-(?:(?:${palette})-\\d+|black|white|\\[(?:#|rgba?\\(|hsla?\\(|oklch\\(|oklab\\(|color\\()[^\\]]*\\])(?:/\\S+)?$`,
  "u",
);

// Drops variants such as `hover:` and the important modifier.
function utility(token: string): string {
  let depth = 0;
  let start = 0;
  for (const [index, char] of token.split("").entries()) {
    if (char === "[" || char === "(") depth += 1;
    else if (char === "]" || char === ")") depth -= 1;
    else if (char === ":" && depth === 0) start = index + 1;
  }
  return token.slice(start).replaceAll(/^!|!$/gu, "");
}

function measureApply(css: string) {
  const classes = Array.from(css.matchAll(/@apply\s+([^;}]+)/gu))
    .flatMap((match) => (match[1] ?? "").trim().split(/\s+/u))
    .filter((token) => token !== "!important");
  return {
    applyArbitraryValues: classes.filter((token) => token.includes("[")).length,
    applyRawColors: classes.filter((token) => rawColor.test(utility(token)))
      .length,
  };
}

const readCss = Effect.fn("readCss")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs.readDirectory(directory, { recursive: true });
  return yield* Effect.forEach(
    entries.filter((entry) => entry.endsWith(".css")),
    (entry) => fs.readFileString(path.join(directory, entry)),
    { concurrency: "unbounded" },
  );
});

const measure = Effect.fn("measure")(function* (config: OxlintConfig) {
  const path = yield* Path.Path;
  const overrides = (config.overrides ?? []).map((override) => ({
    files: override.files,
    shadcnRules: Rec.toEntries(override.rules ?? {}).filter(([name]) =>
      name.startsWith("shadcn/"),
    ),
  }));
  const relaxing = overrides.filter((o) => o.shadcnRules.length > 0);
  const inlineStyleLists = yield* Effect.forEach(
    [
      config.rules["shadcn/no-inline-styles"],
      ...relaxing.flatMap((o) =>
        o.shadcnRules
          .filter(([name]) => name === "shadcn/no-inline-styles")
          .map(([, setting]) => setting),
      ),
    ],
    optionsOf,
    { concurrency: 1 },
  );
  const restyle = yield* optionsOf(config.rules["shadcn/no-restyle"]);
  const arbitraryValues = yield* optionsOf(
    config.rules["shadcn/no-arbitrary-values"],
  );
  const unknownClasses = yield* optionsOf(
    config.rules["shadcn/no-unknown-classes"],
  );
  const contracts = restyle.contracts ?? [];
  const contractEntries = contracts.flatMap((c) =>
    (c.allow ?? []).filter((entry) => entry !== "layout"),
  );
  const measured: typeof baseline = {
    shadcnOverrideFiles: new Set(relaxing.flatMap((o) => o.files)).size,
    shadcnOverrideRules: relaxing.reduce(
      (sum, o) => sum + o.shadcnRules.length,
      0,
    ),
    inlineStyleAllowEntries: inlineStyleLists.reduce(
      (sum, options) => sum + (options.allow?.length ?? 0),
      0,
    ),
    restyleContracts: contracts.length,
    restyleContractEntries: contractEntries.length,
    restyleContractCategories: contractEntries.filter((entry) =>
      categories.has(entry),
    ).length,
    arbitraryValueAllowEntries: (arbitraryValues.allow ?? []).filter(
      (entry) => entry !== "layout",
    ).length,
    unknownClassAllowEntries: unknownClasses.allow?.length ?? 0,
    ...measureApply((yield* readCss(path.join(project, "src"))).join("\n")),
  };
  return measured;
});

effectTest(
  "shadcn lint exceptions do not grow",
  () =>
    Effect.gen(function* () {
      const config = yield* resolvedConfig;
      const actual = yield* measure(config);
      const changes = Rec.toEntries(baseline).flatMap(([key, expected]) => {
        const value = Rec.toEntries(actual).find(([name]) => name === key)?.[1];
        if (value === undefined) return [`${key} has no measurement.`];
        if (value > expected) {
          return [
            `${key} grew from ${expected} to ${value}. Fix the code instead.`,
          ];
        }
        if (value < expected) {
          return [
            `${key} fell to ${value}. Lower its baseline from ${expected}.`,
          ];
        }
        return [];
      });
      assert.deepEqual(changes, []);
    }),
  { layer: NodeServices.layer },
);

effectTest(
  "every restyle contract rejects arbitrary variants",
  () =>
    Effect.gen(function* () {
      const config = yield* resolvedConfig;
      const options = yield* optionsOf(config.rules["shadcn/no-restyle"]);
      assert.deepEqual(options.deny, requiredDeny);
      const ownDeny = (options.contracts ?? [])
        .filter((c) => c.deny !== undefined)
        .map((c) => c.pattern);
      assert.deepEqual(
        ownDeny,
        [],
        "These contracts replace the shared deny list",
      );
    }),
  { layer: NodeServices.layer },
);

test("@apply counts arbitrary values and raw palette colors", () => {
  assert.deepEqual(
    measureApply(`
      .ok { @apply bg-background text-foreground outline-ring/50; }
      .bad { @apply p-[3px] text-gray-500 hover:bg-red-500/40 bg-[#fff] text-white!; }
    `),
    { applyArbitraryValues: 2, applyRawColors: 4 },
  );
});
