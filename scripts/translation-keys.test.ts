import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  checkLocales,
  checkTranslationKeys,
  type Finding,
} from "./translation-keys.ts";

import { Effect, FileSystem, Path, Record as Rec } from "effect";
import { stringifyJson } from "../src/lib/json.ts";
import { effectNodeTest } from "./effect-node-test.ts";

const rootDirectory = fileURLToPath(new URL("..", import.meta.url));

// Keys that come from variables cannot be checked statically. Each entry names
// the file and the argument passed to `t` or `i18nKey`. Keep the keys these
// expressions return in literal tables or switch statements in the same file,
// so the unused key report still sees them.
const dynamicAllowlist = [
  // Forwards the component translator to createPaletteCommands, whose keys
  // are checked in src/lib/command-palette.ts.
  "src/components/command-palette.tsx key",
  // Forward settingsPageName keys, which are checked in src/lib/page-names.ts.
  "src/routes/_dashboard/instance/$instance/settings/$pageId.tsx key",
  "src/routes/_dashboard/user/admin/settings/$pageId.tsx key",
  // Switch over audit log entry types that returns literal keys.
  "src/components/instance-overview/activity-timeline.tsx entryTypeI18nKey(entry.type)",
  // Lookup tables of literal `labelKey` values.
  "src/components/instance-overview/fleet-status.tsx fix.labelKey",
  "src/components/instance-setup/first-bot-setup.tsx fix.labelKey",
  "src/routes/_dashboard/instance/$instance/bot/$botId.tsx fix.labelKey",
  // Inline tuples of [value, literal key] for provider choice cards.
  "src/components/providers/flows/fernan-flow.tsx label",
  "src/components/providers/flows/localts-flow.tsx label",
  "src/components/providers/flows/nicealts-flow.tsx label",
  // Cast error codes from the desktop process, checked with exists() first.
  "src/lib/cast-client.ts key",
  // Lookup table of credential types to literal format hint keys, and the
  // literal labels of the import menu groups.
  "src/components/accounts/add-accounts-menu.tsx credentialFormatKey(type)",
  "src/components/accounts/add-accounts-menu.tsx credentialFormatKey(credentialType)",
  "src/components/accounts/add-accounts-menu.tsx group.label",
  "src/components/accounts/add-accounts-menu.tsx entry.label",
  // Validation message keys of the validation namespace.
  "src/components/settings/string-setting-field.tsx error",
];

function format(items: readonly Finding[]): string {
  return items
    .map(
      (item) =>
        `${item.location} ${item.key}${item.reason ? ` (${item.reason})` : ""}`,
    )
    .join("\n");
}

effectNodeTest("source translation keys exist in en-US", () =>
  Effect.gen(function* () {
    const result = yield* checkTranslationKeys({
      rootDirectory,
      dynamicAllowlist,
    });

    assert.deepEqual(
      result.missing,
      [],
      `Missing keys:\n${format(result.missing)}`,
    );
    assert.deepEqual(
      result.missingPlurals,
      [],
      `Plural problems:\n${format(result.missingPlurals)}`,
    );
    assert.deepEqual(
      result.unpairedPlurals,
      [],
      "Every _one key needs an _other key",
    );
    assert.deepEqual(
      result.countWithoutPlural,
      [],
      "Keys with a word after {{count}} need _one and _other forms",
    );
    assert.deepEqual(
      result.uncheckedDynamic,
      [],
      `Dynamic keys need a dynamicAllowlist entry:\n${format(result.uncheckedDynamic)}`,
    );
    assert.deepEqual(
      result.staleAllowlist,
      [],
      "Remove dynamicAllowlist entries that no longer match source",
    );
  }),
);

// Placeholders that translations may use although en-US does not. Entries are
// `ns:key {{name}}` for every locale, or `locale ns:key {{name}}` for one.
const placeholderAllowlist = [
  // Renamed to {{selected}} and {{count}} for plural forms. The call site
  // still passes the old names until Crowdin translates the new forms.
  "common:dataTable.rowsSelected {{amount}}",
  "common:dataTable.rowsSelected {{total}}",
  "instance:proxy.checkToast.successKept {{total}}",
  // Crowdin: en-UD flipped the placeholder names. Fix these in Crowdin.
  "en-UD instance:scripts.editor.dryRun.valuePlaceholder {{ʎdǝʇ}}",
  "en-UD login:emailCode.description {{lᴉɐɯǝ}}",
  "en-UD login:footer.version {{ʎ}}",
];

// Crowdin translations written in ICU MessageFormat, which i18next shows as
// literal text. Fix these in Crowdin, then remove them here.
const icuAllowlist = [
  "az-AZ common:dataTable.rowsSelected",
  "cs-CZ common:dataTable.rowsSelected",
  "de-DE common:dataTable.selected",
  "es-ES common:dataTable.selected",
  "fi-FI common:dataTable.selected",
  "fr-FR common:dataTable.selected",
  "it-IT common:dataTable.rowsSelected",
  "it-IT common:dataTable.selected",
  "nl-NL common:dataTable.selected",
  "pl-PL common:dataTable.selected",
  "sk-SK common:dataTable.selected",
  "sv-SE common:dataTable.selected",
  "uk-UA common:dataTable.selected",
  "pt-BR instance:proxy.listImportToast.success",
  "pt-BR instance:proxy.removeToast.success",
  "pt-BR instance:proxy.checkToast.success",
  "pt-BR instance:account.removeToast.success",
];

effectNodeTest("translations use the placeholders and syntax of en-US", () =>
  Effect.gen(function* () {
    const { placeholderMismatches, icuStrings } = yield* checkLocales({
      rootDirectory,
    });
    const allowed = (entry: string) =>
      placeholderAllowlist.includes(entry) ||
      placeholderAllowlist.includes(entry.slice(entry.indexOf(" ") + 1));

    assert.deepEqual(
      placeholderMismatches.filter((entry) => !allowed(entry)),
      [],
      "Keep the old placeholder names in en-US, or pass them at the call site and list them in placeholderAllowlist",
    );
    assert.deepEqual(
      placeholderAllowlist.filter(
        (entry) =>
          !placeholderMismatches.some((found) => found.endsWith(entry)),
      ),
      [],
      "Remove placeholderAllowlist entries that no longer match a translation",
    );
    assert.deepEqual(
      icuStrings.filter((entry) => !icuAllowlist.includes(entry)),
      [],
      "Use i18next plural keys (_one, _other) instead of ICU MessageFormat",
    );
    assert.deepEqual(
      icuAllowlist.filter((entry) => !icuStrings.includes(entry)),
      [],
      "Remove icuAllowlist entries that no longer match a translation",
    );
  }),
);

/** Writes the files to a temporary directory that the test scope removes. */
const writeFixture = (files: Record<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({
      prefix: "translation-keys-",
    });
    for (const [file, contents] of Rec.toEntries(files)) {
      const target = path.join(root, file);
      yield* fs.makeDirectory(path.dirname(target), { recursive: true });
      yield* fs.writeFileString(target, contents);
    }
    return root;
  });

const fixture = (files: Record<string, string>) =>
  writeFixture(files).pipe(
    Effect.flatMap((root) => checkTranslationKeys({ rootDirectory: root })),
  );

const catalogs = {
  "locales/en-US/common.json": stringifyJson({
    save: "Save",
    dataTable: { clear: "Clear" },
    bots_one: "{{count}} bot",
    bots_other: "{{count}} bots",
    status: { online: "Online", offline: "Offline" },
    unused: "Unused",
  }),
  "locales/en-US/instance.json": stringifyJson({
    title: "Instance",
    proxy: { added: "Added" },
  }),
};

effectNodeTest(
  "resolves keys against the namespace bound to each translator",
  () =>
    Effect.gen(function* () {
      const result = yield* fixture({
        ...catalogs,
        "src/page.tsx": `
      function Page() {
        const { t } = useTranslation("instance");
        const { t: tCommon } = useTranslation("common");
        return [
          t("title"),
          t("common:save"),
          t("save"),
          tCommon("save"),
          tCommon("title"),
          <Trans i18nKey="instance:proxy.added" />,
          <Trans t={t} i18nKey="proxy.missing" />,
        ];
      }
    `,
      });

      assert.deepEqual(
        result.missing.map((item) => item.key),
        ["instance:save", "common:title", "instance:proxy.missing"],
      );
      assert.deepEqual(result.unused, [
        "common:dataTable.clear",
        "common:bots",
        "common:status.online",
        "common:status.offline",
        "common:unused",
      ]);
    }),
);

effectNodeTest(
  "checks templates, ternaries, wrappers, and qualified literals",
  () =>
    Effect.gen(function* () {
      const result = yield* fixture({
        ...catalogs,
        "src/status.tsx": `
      function Status({ online, kind }) {
        const { t } = useTranslation();
        return [
          t(\`status.\${online ? "online" : "offline"}\`),
          t(\`missing.\${kind}\`),
          t(kind === "bot" ? "save" : "absent"),
          t(kind),
        ];
      }
    `,
        "src/types.ts": `
      export function label(instance: i18n, kind: string) {
        return instance.t(\`instance:gone.\${kind}\`);
      }
    `,
        "src/table.ts": `
      const t = (key: string) => i18n.t(\`common:dataTable.\${key}\`);
      export const labels = [t("clear"), t("reset")];
      export const message = { messageMissingKey: "instance:proxy.gone" };
    `,
      });

      assert.deepEqual(result.missing.map((item) => item.key).toSorted(), [
        "common:absent",
        "common:dataTable.reset",
        // oxlint-disable-next-line eslint/no-template-curly-in-string -- the scanner reports dynamic keys with their source placeholder
        "common:missing.${kind}",
        // oxlint-disable-next-line eslint/no-template-curly-in-string -- the scanner reports dynamic keys with their source placeholder
        "instance:gone.${kind}",
        "instance:proxy.gone",
      ]);
      assert.deepEqual(
        result.dynamic.map((item) => item.key),
        ["src/status.tsx kind"],
      );
    }),
);

effectNodeTest("requires count for keys that only have plural forms", () =>
  Effect.gen(function* () {
    const result = yield* fixture({
      ...catalogs,
      "src/bots.tsx": `
      function Bots({ count }) {
        const { t } = useTranslation("common");
        return [t("bots", { count }), t("bots")];
      }
    `,
    });

    assert.deepEqual(result.missing, []);
    assert.deepEqual(
      result.missingPlurals.map((item) => `${item.location} ${item.reason}`),
      ["src/bots.tsx:4 plural key used without count"],
    );
  }),
);

effectNodeTest("flags count passed to a key that ignores it", () =>
  Effect.gen(function* () {
    const result = yield* fixture({
      ...catalogs,
      "src/count.tsx": `
      function Count({ count, online }) {
        const { t } = useTranslation("common");
        return [
          t("save", { count }),
          t("bots", { count }),
          t(online ? "status.online" : "bots", { count }),
        ];
      }
    `,
      "locales/en-US/instance.json": stringifyJson({
        limit: "Enter a number up to {{count}}.",
      }),
      "src/limit.tsx": `
      function Limit({ count }) {
        const { t } = useTranslation("instance");
        return t("limit", { count });
      }
    `,
    });

    assert.deepEqual(
      result.missingPlurals.map((item) => `${item.location} ${item.key}`),
      ["src/count.tsx:5 common:save"],
    );
  }),
);

effectNodeTest("flags counted words without plural forms", () =>
  Effect.gen(function* () {
    const result = yield* fixture({
      "locales/en-US/common.json": stringifyJson({
        removed: "Removed {{count}} proxies",
        limit: "Enter a number up to {{count}}.",
        bots_one: "{{count}} bot",
        bots_other: "{{count}} bots",
      }),
      "src/empty.ts": "",
    });

    assert.deepEqual(result.countWithoutPlural, ["common:removed"]);
  }),
);

effectNodeTest(
  "flags translation placeholders and ICU syntax that en-US lacks",
  () =>
    Effect.gen(function* () {
      const files = {
        "locales/en-US/common.json": {
          rows_one: "{{selected}} of {{count}} row",
          rows_other: "{{selected}} of {{count}} rows",
          greeting: "Hello {{name}}",
        },
        "locales/de-DE/common.json": {
          rows: "{{amount}} von {{count}} Zeilen",
          greeting: "Hallo {{name}}",
          removed: "{{gone}} is no longer in en-US",
        },
        "locales/fr-FR/common.json": {
          rows_other: "{count, plural, one {# ligne} other {# lignes}}",
        },
      };
      const root = yield* writeFixture(
        Rec.map(files, (contents) => stringifyJson(contents)),
      );
      const report = yield* checkLocales({ rootDirectory: root });

      assert.deepEqual(report, {
        placeholderMismatches: ["de-DE common:rows {{amount}}"],
        icuStrings: ["fr-FR common:rows_other"],
      });
    }),
);

effectNodeTest("checks array items in a catalog by their index", () =>
  Effect.gen(function* () {
    const files = {
      "locales/en-US/common.json": {
        tips: ["Invite {{name}}", { title: "Hello {{name}}" }],
      },
      "locales/de-DE/common.json": {
        tips: ["Lade {{name}} ein", { title: "Hallo {{user}}" }],
      },
    };
    const root = yield* writeFixture(
      Rec.map(files, (contents) => stringifyJson(contents)),
    );
    const report = yield* checkLocales({ rootDirectory: root });

    assert.deepEqual(report, {
      placeholderMismatches: ["de-DE common:tips.1.title {{user}}"],
      icuStrings: [],
    });
  }),
);
