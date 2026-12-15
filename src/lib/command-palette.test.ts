import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "@bufbuild/protobuf";
import { createInstance } from "i18next";
import common from "../../locales/en-US/common.json";
import { ClientDataResponseSchema } from "@/generated/soulfire/client_pb";
import {
  BotDesiredState,
  BotListEntrySchema,
  BotRuntimeState,
} from "@/generated/soulfire/bot_pb";
import {
  GlobalPermission,
  InstancePermission,
  MinecraftAccountProto_AccountTypeProto,
  SettingsDefinitionSchema,
  SettingsPageSchema,
} from "@/generated/soulfire/common_pb";
import {
  InstanceInfoSchema,
  InstanceListResponse_InstanceSchema,
} from "@/generated/soulfire/instance_pb";
import { ScriptInfoSchema } from "@/generated/soulfire/script_pb";
import {
  createPaletteCommands,
  isPalettePinShortcut,
  isPaletteShortcut,
  matchesPaletteFilter,
  readPaletteRecents,
  rememberPaletteCommand,
  resolvePaletteRecents,
  searchPaletteCommands,
  paletteMatchSegments,
} from "./command-palette";
import type { InstanceInfoQueryData } from "./types";

const i18n = createInstance();
void i18n.init({
  lng: "en-US",
  resources: { "en-US": { common } },
  defaultNS: "common",
  initAsync: false,
});
const t = (key: string, options?: Record<string, string | number>) =>
  i18n.t(key, options ?? {});
const project = (
  id: string,
  permissions: InstancePermission[] = [InstancePermission.READ_INSTANCE],
) =>
  create(InstanceListResponse_InstanceSchema, {
    id,
    friendlyName: "Test farm",
    instancePermissions: permissions.map((instancePermission) => ({
      instancePermission,
      granted: true,
    })),
  });
const client = (permissions: GlobalPermission[]) =>
  create(ClientDataResponseSchema, {
    id: "user-1",
    serverPermissions: permissions.map((globalPermission) => ({
      globalPermission,
      granted: true,
    })),
  });
const current: InstanceInfoQueryData = {
  ...create(InstanceInfoSchema, {
    friendlyName: "Test farm",
    instancePermissions: [
      InstancePermission.READ_INSTANCE,
      InstancePermission.READ_BOT_INFO,
    ].map((instancePermission) => ({ instancePermission, granted: true })),
    instanceSettings: [
      create(SettingsPageSchema, {
        id: "anti-afk",
        pageName: "Prevent idle kicks",
        owningPluginId: "idle-plugin",
        entries: [{ namespace: "anti-afk", key: "interval" }],
      }),
    ],
    settingsDefinitions: [
      create(SettingsDefinitionSchema, {
        id: { namespace: "anti-afk", key: "interval" },
        type: { case: "int", value: { uiName: "Movement interval" } },
      }),
    ],
  }),
  id: "farm-1",
  profile: {
    settings: { "anti-afk": { interval: "private-value" } },
    proxies: [],
    accounts: [
      {
        profileId: "bot-id",
        lastKnownName: "AlexBot",
        type: MinecraftAccountProto_AccountTypeProto.MICROSOFT_JAVA_CREDENTIALS,
        accountData: { case: undefined },
        config: [],
        persistentMetadata: [],
      },
    ],
  },
};

test("project destinations obey permissions and keep duplicate names distinct", () => {
  const commands = createPaletteCommands({
    t,
    instances: [
      project("farm-1", [
        InstancePermission.READ_INSTANCE,
        InstancePermission.INSTANCE_COMMAND_EXECUTION,
      ]),
      project("farm-2"),
      project("hidden", []),
    ],
  });
  assert.equal(
    new Set(commands.map((command) => command.id)).size,
    commands.length,
  );
  assert.deepEqual(
    commands.find((command) => command.id === "project:farm-2")?.destination,
    { to: "/instance/$instance", params: { instance: "farm-2" } },
  );
  assert.ok(commands.some((command) => command.id === "terminal:farm-1"));
  assert.ok(!commands.some((command) => command.id === "terminal:farm-2"));
  assert.ok(!commands.some((command) => command.id === "bots:farm-1"));
  assert.ok(!commands.some((command) => command.id.endsWith(":hidden")));
});

test("creation and administration require granted permissions", () => {
  const restricted = createPaletteCommands({
    t,
    instances: [],
    client: client([]),
  });
  assert.ok(
    !restricted.some(
      (command) =>
        command.group === "admin" || command.action === "create-project",
    ),
  );
  const allowed = createPaletteCommands({
    t,
    instances: [],
    client: client([
      GlobalPermission.READ_SERVER_CONFIG,
      GlobalPermission.READ_USER,
      GlobalPermission.CREATE_INSTANCE,
    ]),
  });
  assert.ok(allowed.some((command) => command.id === "create-project"));
  assert.ok(allowed.some((command) => command.id === "admin-users"));
  assert.ok(
    !allowed.some(
      (command) =>
        command.id === "admin-logs" || command.id === "admin-terminal",
    ),
  );
  const denied = client([GlobalPermission.CREATE_INSTANCE]);
  const [permission] = denied.serverPermissions;
  assert.ok(permission);
  permission.granted = false;
  assert.ok(
    !createPaletteCommands({ t, instances: [], client: denied }).some(
      (command) => command.id === "create-project",
    ),
  );
});

const offersCopyUrl = (desktop: boolean) =>
  createPaletteCommands({ t, instances: [], desktop }).some(
    (command) => command.id === "copy-url",
  );

test("the desktop app offers no Copy URL command", () => {
  assert.equal(offersCopyUrl(false), true);
  assert.equal(offersCopyUrl(true), false);
});

test("current project indexes bot identities, scripts, and setting labels without values", () => {
  const commands = createPaletteCommands({
    t,
    instances: [project(current.id)],
    current,
    scripts: [
      create(ScriptInfoSchema, {
        id: "script-1",
        name: "Reconnect test",
        description: "Connection recovery",
      }),
    ],
  });
  assert.equal(
    searchPaletteCommands(commands, "movement interval")[0]?.id,
    'setting:farm-1:["anti-afk","anti-afk","interval"]',
  );
  assert.equal(
    searchPaletteCommands(commands, "idle-plugin")[0]?.id,
    "settings:farm-1:anti-afk",
  );
  assert.equal(searchPaletteCommands(commands, "private-value").length, 0);
  assert.deepEqual(
    commands.find((command) => command.id === "bot:farm-1:bot-id")?.destination,
    {
      to: "/instance/$instance/bot/$botId",
      params: { instance: "farm-1", botId: "bot-id" },
    },
  );
  assert.equal(
    searchPaletteCommands(commands, "recovery")[0]?.id,
    "script:farm-1:script-1",
  );
  assert.ok(commands.some((command) => command.group === "currentProject"));
});

test("removed projects and revoked access cannot reappear through cached detail or recents", () => {
  const previous = createPaletteCommands({
    t,
    instances: [project(current.id)],
    current,
  });
  const recentIds = ["bot:farm-1:bot-id", "project:farm-1"];
  assert.equal(resolvePaletteRecents(previous, recentIds).length, 2);
  for (const instances of [[], [project(current.id)]]) {
    const commands = createPaletteCommands({
      t,
      instances,
      current: { ...current, instancePermissions: [] },
    });
    assert.equal(resolvePaletteRecents(commands, recentIds).length, 0);
    assert.ok(
      !commands.some((command) => command.context === current.friendlyName),
    );
  }
});

test("fuzzy search matches case, accents, aliases, and multiple words in either order", () => {
  const commands = createPaletteCommands({
    t,
    instances: [
      project("farm-1", [
        InstancePermission.READ_INSTANCE,
        InstancePermission.INSTANCE_SUBSCRIBE_LOGS,
      ]),
    ],
  });
  for (const query of ["farm console", "CONSOLE FARM", "frm trmnl"]) {
    assert.equal(
      searchPaletteCommands(commands, query)[0]?.id,
      "terminal:farm-1",
    );
  }
  const [first] = commands;
  assert.ok(first);
  const accented = { ...first, label: "Café" };
  assert.equal(searchPaletteCommands([accented], "cafe").length, 1);
  assert.equal(
    searchPaletteCommands(commands, "nothing-matches-9xqz").length,
    0,
  );
  assert.deepEqual(searchPaletteCommands(commands, "  "), commands);
});

test("recents are deduplicated, bounded, validated, and resolved from the current catalog", () => {
  let ids: string[] = [];
  for (let index = 0; index < 10; index++)
    ids = rememberPaletteCommand(ids, `project:${index}`);
  ids = rememberPaletteCommand(ids, "project:5");
  assert.equal(ids.length, 8);
  assert.equal(ids[0], "project:5");
  assert.equal(ids.filter((id) => id === "project:5").length, 1);
  assert.deepEqual(
    readPaletteRecents(
      { getItem: () => '["projects",42,"projects","about"]' },
      "key",
    ),
    ["projects", "about"],
  );
  for (const value of ["not json", "null", "{}", "123"])
    assert.deepEqual(readPaletteRecents({ getItem: () => value }, "key"), []);
  assert.deepEqual(
    readPaletteRecents(
      {
        getItem: () => {
          // oxlint-disable-next-line effect-native/no-throw -- Simulate a synchronous browser storage exception in the fallback test.
          throw new Error("Storage denied");
        },
      },
      "key",
    ),
    [],
  );
  const commands = createPaletteCommands({ t, instances: [] });
  assert.deepEqual(
    resolvePaletteRecents(commands, ["about", "missing", "projects"]).map(
      (command) => command.id,
    ),
    ["projects"],
  );
});

test("the menu shortcut uses Command on macOS and Ctrl elsewhere", () => {
  const event = {
    key: "k",
    code: "KeyK",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
  };
  assert.equal(isPaletteShortcut(event, false), false);
  assert.equal(isPaletteShortcut({ ...event, ctrlKey: true }, false), true);
  assert.equal(isPaletteShortcut({ ...event, metaKey: true }, false), false);
  assert.equal(
    isPaletteShortcut({ ...event, metaKey: true, key: "K" }, true),
    true,
  );
  // Ctrl+K deletes to the end of the line in macOS text fields.
  assert.equal(isPaletteShortcut({ ...event, ctrlKey: true }, true), false);
  // A Cyrillic layout types "л" on the K key.
  assert.equal(
    isPaletteShortcut({ ...event, ctrlKey: true, key: "л" }, false),
    true,
  );
  // Dvorak puts another letter on the physical K key.
  assert.equal(
    isPaletteShortcut({ ...event, ctrlKey: true, key: "t" }, false),
    false,
  );
  for (const modifier of [
    "altKey",
    "shiftKey",
    "repeat",
    "isComposing",
  ] as const)
    assert.equal(
      isPaletteShortcut({ ...event, ctrlKey: true, [modifier]: true }, false),
      false,
    );
});

test("pinning uses the same platform modifier as the menu shortcut", () => {
  const event = {
    key: "p",
    code: "KeyP",
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
  };
  assert.equal(isPalettePinShortcut(event, false), true);
  assert.equal(isPalettePinShortcut(event, true), false);
  assert.equal(
    isPalettePinShortcut({ ...event, ctrlKey: false, metaKey: true }, true),
    true,
  );
  assert.equal(isPalettePinShortcut({ ...event, key: "k" }, false), false);
});

test("individual setting results link to an exact field rather than only its page", () => {
  const commands = createPaletteCommands({
    t,
    instances: [project(current.id)],
    current,
  });
  const result = searchPaletteCommands(commands, "movement interval")[0];
  assert.ok(result);
  assert.equal(result.label, "Movement interval");
  assert.equal(result.description, "Prevent idle kicks");
  assert.deepEqual(result.destination, {
    to: "/instance/$instance/settings/$pageId",
    params: { instance: current.id, pageId: "anti-afk" },
    search: { focusNamespace: "anti-afk", focusKey: "interval" },
  });
});

test("exact names outrank aliases and context, with current project and recency breaking ties", () => {
  const base = createPaletteCommands({ t, instances: [] })[0];
  assert.ok(base);
  const alias = {
    ...base,
    id: "alias",
    label: "Logs",
    keywords: ["Terminal"],
    projectId: "current",
  };
  const exact = {
    ...base,
    id: "exact",
    label: "Terminal",
    projectId: "elsewhere",
  };
  assert.equal(
    searchPaletteCommands([alias, exact], "terminal", {
      currentProjectId: "current",
      recentIds: ["alias"],
    })[0]?.id,
    "exact",
  );
  assert.equal(
    searchPaletteCommands([alias], "terminal")[0]?.matchedText,
    "Terminal",
  );
  const duplicate = { ...exact, id: "other", projectId: "current" };
  assert.equal(
    searchPaletteCommands([exact, duplicate], "terminal", {
      currentProjectId: "current",
    })[0]?.id,
    "other",
  );
  assert.equal(
    searchPaletteCommands([exact, { ...exact, id: "recent" }], "terminal", {
      recentIds: ["recent"],
    })[0]?.id,
    "recent",
  );
});

test("highlight spans preserve accents, Unicode, and literal text", () => {
  assert.deepEqual(paletteMatchSegments("Café settings", "cafe"), [
    { text: "Café", matched: true },
    { text: " settings", matched: false },
  ]);
  for (const text of [
    "Cafe\u0301 settings",
    "Bot 🧪",
    "<script>alert(1)</script>",
  ]) {
    const segments = paletteMatchSegments(text, "bot");
    assert.equal(segments.map((segment) => segment.text).join(""), text);
  }
  assert.deepEqual(
    paletteMatchSegments("Terminal", "trmnl")
      .filter((segment) => segment.matched)
      .map((segment) => segment.text)
      .join(""),
    "Trmnl",
  );
});

test("bot and script operations require control permissions and never include empty targets", () => {
  const denied = createPaletteCommands({
    t,
    instances: [project(current.id)],
    current,
  });
  assert.ok(!denied.some((command) => command.operation));
  const [account] = current.profile.accounts;
  assert.ok(account);
  const authorized = {
    ...current,
    instancePermissions: [
      ...current.instancePermissions,
      ...[
        InstancePermission.CONTROL_BOTS,
        InstancePermission.EXECUTE_SCRIPTS,
      ].map((instancePermission) => ({
        $typeName: "soulfire.v1.InstancePermissionState" as const,
        instancePermission,
        granted: true,
      })),
    ],
    profile: {
      ...current.profile,
      accounts: [
        ...current.profile.accounts,
        {
          ...account,
          profileId: "stopped",
          lastKnownName: "Stopped",
        },
        {
          ...account,
          profileId: "failed",
          lastKnownName: "Failed",
        },
      ],
    },
  };
  const commands = createPaletteCommands({
    t,
    instances: [project(current.id)],
    current: authorized,
    bots: [
      create(BotListEntrySchema, {
        profileId: "bot-id",
        isOnline: true,
        status: { desiredState: BotDesiredState.RUNNING },
      }),
      create(BotListEntrySchema, {
        profileId: "failed",
        status: {
          desiredState: BotDesiredState.RUNNING,
          runtimeState: BotRuntimeState.FAILED,
        },
      }),
    ],
    scripts: [
      create(ScriptInfoSchema, {
        id: "script-1",
        name: "Recover",
        paused: true,
      }),
    ],
  });
  assert.deepEqual(
    commands.find((command) => command.id === `start-bots:${current.id}`)
      ?.operation,
    {
      kind: "bot",
      action: "start",
      instanceId: current.id,
      botIds: ["stopped"],
    },
  );
  assert.deepEqual(
    commands.find((command) => command.id === `retry-bots:${current.id}`)
      ?.operation,
    {
      kind: "bot",
      action: "restart",
      instanceId: current.id,
      botIds: ["failed"],
    },
  );
  assert.equal(
    commands.find((command) => command.id === `start-bots:${current.id}`)
      ?.label,
    "Start 1 bot",
  );
  assert.deepEqual(
    commands.find(
      (command) => command.id === `activate-script:${current.id}:script-1`,
    )?.operation,
    {
      kind: "script",
      action: "activate",
      instanceId: current.id,
      scriptId: "script-1",
    },
  );
  assert.equal(
    commands.find((command) => command.id === `bot:${current.id}:bot-id`)
      ?.status?.label,
    "Connected",
  );
  assert.equal(
    commands.find((command) => command.id === `script:${current.id}:script-1`)
      ?.status?.label,
    "Off",
  );
  assert.ok(
    !commands.some(
      (command) =>
        command.operation?.kind === "bot" &&
        command.operation.botIds.length === 0,
    ),
  );
});

test("type filters overlap by meaning and every readable project can be browsed", () => {
  const commands = createPaletteCommands({
    t,
    client: client([]),
    instances: [project(current.id), project("farm-2"), project("hidden", [])],
    current: {
      ...current,
      instancePermissions: [
        ...current.instancePermissions,
        {
          $typeName: "soulfire.v1.InstancePermissionState" as const,
          instancePermission: InstancePermission.CONTROL_BOTS,
          granted: true,
        },
      ],
    },
  });
  const ids = (filter: Parameters<typeof matchesPaletteFilter>[1]) =>
    commands
      .filter((command) => matchesPaletteFilter(command, filter))
      .map((command) => command.id);
  assert.deepEqual(
    commands
      .filter((command) => command.action === "browse-project")
      .map((command) => [command.id, command.projectId]),
    [
      [`browse-project:${current.id}`, current.id],
      ["browse-project:farm-2", "farm-2"],
    ],
  );
  assert.ok(ids("bots").includes(`bot:${current.id}:bot-id`));
  assert.ok(ids("bots").includes(`stop-bot:${current.id}:bot-id`));
  assert.ok(ids("actions").includes(`stop-bot:${current.id}:bot-id`));
  assert.ok(!ids("actions").includes(`bot:${current.id}:bot-id`));
  assert.ok(ids("projects").includes("browse-project:farm-2"));
  assert.ok(ids("projects").includes("project:farm-2"));
  assert.ok(!ids("projects").includes("theme-dark"));
  assert.ok(ids("settings").every((id) => id.startsWith("setting")));
  assert.equal(ids("all").length, commands.length);
});

const otherProject = (
  id: string,
  permissions: InstancePermission[] = [
    InstancePermission.READ_INSTANCE,
    InstancePermission.READ_BOT_INFO,
  ],
): InstanceInfoQueryData => ({
  ...create(InstanceInfoSchema, {
    friendlyName: `Server copy ${id}`,
    instancePermissions: permissions.map((instancePermission) => ({
      instancePermission,
      granted: true,
    })),
    instanceSettings: [
      create(SettingsPageSchema, {
        id: "bot",
        pageName: "Bot settings",
        entries: [{ namespace: "bot", key: "protocol" }],
      }),
      create(SettingsPageSchema, {
        id: "account",
        pageName: "Account settings",
        entries: [
          { namespace: "account", key: "shuffle-accounts" },
          { namespace: "account", key: "account-import-concurrency" },
        ],
      }),
      create(SettingsPageSchema, {
        id: "proxy",
        pageName: "Proxy settings",
        entries: [{ namespace: "proxy", key: "proxy-check-address" }],
      }),
    ],
    settingsDefinitions: [
      create(SettingsDefinitionSchema, {
        id: { namespace: "bot", key: "protocol" },
        type: {
          case: "combo",
          value: {
            uiName: "Game version",
            description: "Version used to join the Minecraft server",
            options: [{ id: "v1", displayName: "Java Edition 1.21.4" }],
            def: "v1",
          },
        },
      }),
      create(SettingsDefinitionSchema, {
        id: { namespace: "account", key: "shuffle-accounts" },
        type: { case: "bool", value: { uiName: "Shuffle accounts" } },
      }),
      create(SettingsDefinitionSchema, {
        id: { namespace: "account", key: "account-import-concurrency" },
        type: { case: "int", value: { uiName: "Import concurrency" } },
      }),
      create(SettingsDefinitionSchema, {
        id: { namespace: "proxy", key: "proxy-check-address" },
        type: { case: "string", value: { uiName: "Check address" } },
      }),
    ],
  }),
  id,
  profile: {
    settings: { bot: { protocol: "secret-value" } },
    proxies: [],
    accounts: [
      {
        profileId: `${id}-bot`,
        lastKnownName: "FarBot",
        type: MinecraftAccountProto_AccountTypeProto.MICROSOFT_JAVA_CREDENTIALS,
        accountData: { case: undefined },
        config: [],
        persistentMetadata: [],
      },
    ],
  },
});

test("global search covers each indexed project's own fields, descriptions, and options", () => {
  const commands = createPaletteCommands({
    t,
    instances: [project(current.id), project("far")],
    current,
    indexed: [{ project: otherProject("far") }],
  });
  const option = searchPaletteCommands(commands, "java edition")[0];
  assert.ok(option);
  assert.equal(option.id, 'setting:far:["bot","bot","protocol"]');
  assert.equal(option.context, "Test farm");
  assert.equal(option.matchedText, "Java Edition 1.21.4");
  assert.equal(option.searchOnly, true);
  assert.equal(
    searchPaletteCommands(commands, "minecraft server")[0]?.id,
    option.id,
  );
  // One project's schema is never copied to another project.
  assert.ok(
    !commands.some((command) => command.id.startsWith('setting:farm-1:["bot"')),
  );
  assert.ok(
    !commands.some((command) =>
      command.id.startsWith('setting:far:["anti-afk"'),
    ),
  );
  assert.equal(searchPaletteCommands(commands, "secret-value").length, 0);
  // Other projects have destinations only: no live status and no operations.
  const bot = commands.find((command) => command.id === "bot:far:far-bot");
  assert.equal(bot?.status, undefined);
  assert.ok(
    !commands.some((command) => command.operation?.instanceId === "far"),
  );
});

test("indexed projects need list access and their own read permission", () => {
  for (const [instances, info] of [
    [[project(current.id)], otherProject("far")],
    [[project(current.id), project("far", [])], otherProject("far")],
    [[project(current.id), project("far")], otherProject("far", [])],
  ] as const) {
    const commands = createPaletteCommands({
      t,
      instances: [...instances],
      current,
      indexed: [{ project: info }],
    });
    assert.ok(!commands.some((command) => command.id.includes(":far:")));
  }
});

test("indexed bot names respect refreshed list permissions over cached detail", () => {
  const info = otherProject("far");
  for (const granted of [true, false]) {
    const commands = createPaletteCommands({
      t,
      instances: [
        project("far", [
          InstancePermission.READ_INSTANCE,
          ...(granted ? [InstancePermission.READ_BOT_INFO] : []),
        ]),
      ],
      indexed: [{ project: info }],
    });
    assert.equal(
      commands.some((command) => command.id === "bot:far:far-bot"),
      granted,
    );
  }
});

test("account and proxy fields open above their tables, except fields edited in dialogs", () => {
  const commands = createPaletteCommands({
    t,
    instances: [project("far")],
    indexed: [{ project: otherProject("far") }],
  });
  assert.deepEqual(
    searchPaletteCommands(commands, "shuffle accounts")[0]?.destination,
    {
      to: "/instance/$instance/accounts",
      params: { instance: "far" },
      search: { focusNamespace: "account", focusKey: "shuffle-accounts" },
    },
  );
  for (const hidden of ["account-import-concurrency", "proxy-check-address"])
    assert.ok(!commands.some((command) => command.id.includes(hidden)));
  assert.ok(!commands.some((command) => command.id === "settings:far:account"));
});

test("server fields need READ_SERVER_CONFIG and link to the exact admin field", () => {
  const server = {
    serverSettings: [
      create(SettingsPageSchema, {
        id: "server",
        pageName: "Server settings",
        entries: [{ namespace: "server", key: "public-address" }],
      }),
    ],
    settingsDefinitions: [
      create(SettingsDefinitionSchema, {
        id: { namespace: "server", key: "public-address" },
        type: {
          case: "string",
          value: { uiName: "Public address", description: "Reachable URL" },
        },
      }),
    ],
    plugins: [],
  };
  const denied = createPaletteCommands({
    t,
    instances: [],
    client: client([]),
    server,
  });
  assert.ok(!denied.some((command) => command.id.startsWith("server-setting")));
  const allowed = createPaletteCommands({
    t,
    instances: [],
    client: client([GlobalPermission.READ_SERVER_CONFIG]),
    server,
  });
  const field = searchPaletteCommands(allowed, "reachable url")[0];
  assert.equal(field?.context, "SoulFire server");
  assert.deepEqual(field.destination, {
    to: "/user/admin/settings/$pageId",
    params: { pageId: "server" },
    search: { focusNamespace: "server", focusKey: "public-address" },
  });
  // The fixed server settings command already covers the page itself.
  assert.ok(
    !allowed.some((command) => command.id === "server-settings:server"),
  );
});

test("long descriptions match contiguous text, not scattered letters", () => {
  const base = createPaletteCommands({ t, instances: [] })[0];
  assert.ok(base);
  const command = {
    ...base,
    id: "described",
    label: "Read timeout",
    details: ["Seconds to wait for a server response before reconnecting"],
  };
  assert.equal(searchPaletteCommands([command], "stwfr").length, 0);
  assert.equal(
    searchPaletteCommands([command], "server response")[0]?.matchedText,
    command.details[0],
  );
});
