import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";

// Counts the exceptions to the shadcn lint rules. Each count may only go down.
// When you remove an exception, lower its baseline here in the same change.
const baseline = {
  shadcnOverrideFiles: 15,
  shadcnOverrideRules: 20,
  inlineStyleAllowEntries: 49,
  restyleContracts: 59,
  restyleContractEntries: 241,
  restyleContractCategories: 0,
  arbitraryValueAllowEntries: 0,
  unknownClassAllowEntries: 3,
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
const decodeConfig = Schema.decodeUnknownSync(configSchema);
const decodeRuleSetting = Schema.decodeUnknownSync(ruleSettingSchema);

const project = fileURLToPath(new URL("../", import.meta.url));

function resolvedConfig(): OxlintConfig {
  const result = spawnSync("oxlint", ["--print-config"], {
    cwd: project,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(project, "node_modules/.bin")}${delimiter}${process.env["PATH"]}`,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return decodeConfig(JSON.parse(result.stdout));
}

function optionsOf(value: unknown): RuleOptions {
  if (value === undefined) return {};
  const setting = decodeRuleSetting(value);
  return typeof setting === "string" ? {} : (setting[1] ?? {});
}

function measure(config: OxlintConfig): typeof baseline {
  const overrides = (config.overrides ?? []).map((override) => ({
    files: override.files,
    shadcnRules: Object.entries(override.rules ?? {}).filter(([name]) =>
      name.startsWith("shadcn/"),
    ),
  }));
  const relaxing = overrides.filter((o) => o.shadcnRules.length > 0);
  const inlineStyleLists = [
    optionsOf(config.rules["shadcn/no-inline-styles"]),
    ...relaxing.flatMap((o) =>
      o.shadcnRules
        .filter(([name]) => name === "shadcn/no-inline-styles")
        .map(([, setting]) => optionsOf(setting)),
    ),
  ];
  const contracts =
    optionsOf(config.rules["shadcn/no-restyle"]).contracts ?? [];
  const contractEntries = contracts.flatMap((c) =>
    (c.allow ?? []).filter((entry) => entry !== "layout"),
  );
  return {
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
    arbitraryValueAllowEntries: (
      optionsOf(config.rules["shadcn/no-arbitrary-values"]).allow ?? []
    ).filter((entry) => entry !== "layout").length,
    unknownClassAllowEntries:
      optionsOf(config.rules["shadcn/no-unknown-classes"]).allow?.length ?? 0,
  };
}

test("shadcn lint exceptions do not grow", () => {
  const actual = measure(resolvedConfig());
  const changes = Object.entries(baseline).flatMap(([key, expected]) => {
    const value = Object.entries(actual).find(([name]) => name === key)?.[1];
    if (value === undefined) return [`${key} has no measurement.`];
    if (value > expected) {
      return [
        `${key} grew from ${expected} to ${value}. Fix the code instead.`,
      ];
    }
    if (value < expected) {
      return [`${key} fell to ${value}. Lower its baseline from ${expected}.`];
    }
    return [];
  });
  assert.deepEqual(changes, []);
});

test("every restyle contract rejects arbitrary variants", () => {
  const options = optionsOf(resolvedConfig().rules["shadcn/no-restyle"]);
  assert.deepEqual(options.deny, requiredDeny);
  const ownDeny = (options.contracts ?? [])
    .filter((c) => c.deny !== undefined)
    .map((c) => c.pattern);
  assert.deepEqual(ownDeny, [], "These contracts replace the shared deny list");
});
