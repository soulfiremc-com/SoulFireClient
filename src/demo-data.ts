import { BotLifecycleKind } from "@/generated/soulfire/bot_live_pb";
import type { FeedEntry } from "@/components/instance-overview/live-feed-buffer";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { millisToDate } from "@/lib/clock.ts";
import { stringifyJson } from "@/lib/json.ts";
import {
  BotConnectionPhase,
  BotDesiredState,
  type BotInfoResponse,
  BotInfoResponseSchema,
  type BotListResponse,
  BotListResponseSchema,
  BotRuntimeState,
} from "@/generated/soulfire/bot_pb";
import type { ClientDataResponse } from "@/generated/soulfire/client_pb";
import {
  GlobalPermission,
  InstancePermission,
  SettingsPageEntryScopeType,
  ServerPluginSchema,
  type SettingsDefinition,
  type SettingsPage,
  StringSetting_InputType,
  UserRole,
} from "@/generated/soulfire/common_pb";
import {
  type InstanceAuditLogResponse,
  InstanceAuditLogResponse_AuditLogEntryType,
  InstanceAuditLogResponseSchema,
  InstancePermissionStateSchema,
} from "@/generated/soulfire/instance_pb";
import {
  type GetInstanceMetricsResponse,
  GetInstanceMetricsResponseSchema,
  type GetServerMetricsResponse,
  GetServerMetricsResponseSchema,
  MetricsDistributionsSchema,
} from "@/generated/soulfire/metrics_pb";
import {
  CategoryDefinitionSchema,
  EdgeStyle,
  type GetNodeTypesResponse,
  GetNodeTypesResponseSchema,
  HandleShape,
  type NodeTypeDefinition,
  NodeTypeDefinitionSchema,
  type PortDefinition,
  PortDefinitionSchema,
  PortType,
  PortTypeMetadataSchema,
  TypeDescriptorSchema,
} from "@/generated/soulfire/script_pb";
import { getEnumEntries } from "@/lib/types.ts";

export const demoInstancePermissions = getEnumEntries(InstancePermission).map(
  ({ value }) =>
    create(InstancePermissionStateSchema, {
      instancePermission: value,
      granted: true,
    }),
);

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- demo fixtures list only the fields that the demo screens read
export const demoClientData = {
  id: "00000000-0000-0000-0000-000000000000",
  username: "root",
  role: UserRole.ADMIN,
  email: "root@soulfiremc.com",
  serverPermissions: getEnumEntries(GlobalPermission).map((permission) => ({
    globalPermission: permission.value,
    granted: true,
  })),
  serverInfo: {
    version: "DEMO",
    commitHash: "DEMO",
    branchName: "DEMO",
    publicApiAddress: "https://demo.soulfiremc.com",
    publicWebdavAddress: "https://demo.soulfiremc.com/webdav",
    publicDocsAddress: "https://demo.soulfiremc.com/docs",
    publicMcpAddress: "https://demo.soulfiremc.com/mcp",
    minecraftVersion: "1.21.11",
  },
} as ClientDataResponse;

// The overview and the bot page both read this, so they show the same vitals.
/** Sample events for the read-only demo. No server stream is opened. */
export function demoFeed(now: number, botName?: string): FeedEntry[] {
  const name = demoBotList.bots[0]?.accountName;
  if (!name || (botName !== undefined && botName !== name)) return [];
  const event = (id: number, seconds: number) => ({
    id,
    botNames: [name],
    timestamp: millisToDate(now - seconds * 1000),
  });
  return [
    {
      ...event(1, 126),
      kind: "lifecycle",
      lifecycleKind: BotLifecycleKind.BOT_LIFECYCLE_CONNECTING,
    },
    {
      ...event(2, 125),
      kind: "lifecycle",
      lifecycleKind: BotLifecycleKind.BOT_LIFECYCLE_CONNECTED,
    },
    {
      ...event(3, 124),
      kind: "lifecycle",
      lifecycleKind: BotLifecycleKind.BOT_LIFECYCLE_SPAWNED,
    },
    {
      ...event(4, 123),
      kind: "chat",
      senderName: name,
      text: "Hello from SoulFire",
    },
    { ...event(5, 35), kind: "chat", senderName: "Steve", text: "hello" },
    { ...event(6, 34), kind: "chat", senderName: name, text: "Hello, Steve!" },
  ];
}

const demoLiveState = {
  x: 0.5,
  y: 64,
  z: 0.5,
  health: 20,
  maxHealth: 20,
  foodLevel: 20,
  saturationLevel: 5,
};

export const demoBotList = create(BotListResponseSchema, {
  bots: [
    {
      profileId: "607d30e7-115b-3838-914a-e4229c2b985d",
      isOnline: true,
      connectionPhase: BotConnectionPhase.SPAWNED,
      liveState: demoLiveState,
      pingMs: 42,
      accountName: "Pistonmaster",
      status: {
        profileId: "607d30e7-115b-3838-914a-e4229c2b985d",
        desiredState: BotDesiredState.RUNNING,
        runtimeState: BotRuntimeState.RUNNING,
        updatedAt: create(TimestampSchema, {
          seconds: 0n,
          nanos: 0,
        }),
      },
    },
  ],
}) satisfies BotListResponse;

const DEMO_METRICS_INTERVAL_MS = 3000;
const DEMO_METRICS_SNAPSHOTS = 600;

/** A steady wave with some noise. The same time always gives the same value. */
function demoWave(time: number, period: number, seed: number): number {
  const step = time / DEMO_METRICS_INTERVAL_MS;
  const noise = Math.sin(step * 12.9898 + seed * 78.233) * 43_758.5453;
  return (
    0.5 +
    0.35 * Math.sin((step / period) * Math.PI * 2 + seed) +
    0.15 * (noise - Math.floor(noise))
  );
}

/**
 * Thirty minutes of metrics for the one demo bot, at the server's 3 second
 * interval, so the overview charts have data without a server.
 */
export function demoInstanceMetrics(now: number): GetInstanceMetricsResponse {
  const last =
    Math.floor(now / DEMO_METRICS_INTERVAL_MS) * DEMO_METRICS_INTERVAL_MS;
  const snapshots = Array.from(
    { length: DEMO_METRICS_SNAPSHOTS },
    (_, index) => {
      const time =
        last - (DEMO_METRICS_SNAPSHOTS - 1 - index) * DEMO_METRICS_INTERVAL_MS;
      const packetsIn = Math.round(80 + 60 * demoWave(time, 140, 1));
      const packetsOut = Math.round(20 + 15 * demoWave(time, 90, 2));
      return {
        timestamp: create(TimestampSchema, {
          seconds: BigInt(Math.floor(time / 1000)),
        }),
        botsOnline: 1,
        botsTotal: 1,
        packetsReceivedPerSecond: packetsIn,
        packetsSentPerSecond: packetsOut,
        bytesReceivedPerSecond: packetsIn * 210,
        bytesSentPerSecond: packetsOut * 48,
        avgTickDurationMs: 2 + 3 * demoWave(time, 60, 3),
        maxTickDurationMs: 6 + 6 * demoWave(time, 45, 4),
        avgHealth: demoLiveState.health,
      };
    },
  );
  return create(GetInstanceMetricsResponseSchema, {
    snapshots,
    distributions: create(MetricsDistributionsSchema, {
      healthHistogram: [],
      foodHistogram: [],
      dimensionCounts: {},
      gameModeCounts: {},
      botPositions: [],
    }),
  });
}

/** How long the demo server has run before the newest snapshot. */
const DEMO_SERVER_UPTIME_MS = 3 * 60 * 60 * 1000 + 12 * 60 * 1000;
const MEGABYTE = 1024 * 1024;

/** Thirty minutes of server metrics, matching the demo project metrics. */
export function demoServerMetrics(now: number): GetServerMetricsResponse {
  const last =
    Math.floor(now / DEMO_METRICS_INTERVAL_MS) * DEMO_METRICS_INTERVAL_MS;
  const snapshots = Array.from(
    { length: DEMO_METRICS_SNAPSHOTS },
    (_, index) => {
      const age =
        (DEMO_METRICS_SNAPSHOTS - 1 - index) * DEMO_METRICS_INTERVAL_MS;
      const time = last - age;
      const heapUsed = Math.round(
        (280 + 160 * demoWave(time, 200, 5)) * MEGABYTE,
      );
      const threads = Math.round(58 + 8 * demoWave(time, 120, 6));
      return {
        timestamp: create(TimestampSchema, {
          seconds: BigInt(Math.floor(time / 1000)),
        }),
        processCpuLoad: 0.04 + 0.12 * demoWave(time, 80, 7),
        systemCpuLoad: 0.18 + 0.2 * demoWave(time, 110, 8),
        heapUsedBytes: BigInt(heapUsed),
        heapCommittedBytes: BigInt(640 * MEGABYTE),
        heapMaxBytes: BigInt(2048 * MEGABYTE),
        nonHeapUsedBytes: BigInt(140 * MEGABYTE),
        threadCount: threads,
        daemonThreadCount: threads - 12,
        uptimeMs: BigInt(DEMO_SERVER_UPTIME_MS - age),
        availableProcessors: 8,
        totalBotsOnline: 1,
        totalBotsTotal: 1,
      };
    },
  );
  return create(GetServerMetricsResponseSchema, { snapshots });
}

// Matches demoBotList, so the bot page shows the same state as the overview.
export const demoBotInfo = create(BotInfoResponseSchema, {
  status: demoBotList.bots[0]?.status,
  liveState: demoLiveState,
}) satisfies BotInfoResponse;

const DEMO_BOT_ID = "607d30e7-115b-3838-914a-e4229c2b985d";
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const demoAuditUsers = {
  root: {
    id: demoClientData.id,
    username: demoClientData.username,
    email: demoClientData.email,
  },
  steve: {
    id: "8c3f2a10-5d4e-4b7a-9f21-3e6d7c8b9a01",
    username: "steve",
    email: "steve@soulfiremc.com",
  },
};

function demoBotChange(state: string, botIds: string[]) {
  return stringifyJson({ state, count: botIds.length, botIds });
}

function demoPluginRpc(method: string, status: string) {
  return stringifyJson({
    pluginId: "chat-logger",
    service: "soulfire.plugin.chatlogger.v1.ChatLoggerService",
    method,
    botId: DEMO_BOT_ID,
    taskId: "",
    status,
  });
}

/**
 * A few days of project activity by two people, so the audit log and the
 * overview have entries without a server. Times count back from now.
 */
export function demoAuditLog(now: number): InstanceAuditLogResponse {
  const Type = InstanceAuditLogResponse_AuditLogEntryType;
  const entries = [
    [12 * MINUTE_MS, "root", Type.EXECUTE_COMMAND, "say Hello from SoulFire"],
    [
      38 * MINUTE_MS,
      "root",
      Type.BOT_DESIRED_STATE_CHANGE,
      demoBotChange("BOT_DESIRED_STATE_RUNNING", [DEMO_BOT_ID]),
    ],
    [
      HOUR_MS + 5 * MINUTE_MS,
      "steve",
      Type.PLUGIN_RPC,
      demoPluginRpc("GetRecentMessages", "OK"),
    ],
    [2 * HOUR_MS, "steve", Type.EXECUTE_COMMAND, "walk xyz 120 64 -40"],
    [
      3 * HOUR_MS + 20 * MINUTE_MS,
      "root",
      Type.BOT_RESTART,
      demoBotChange("BOT_DESIRED_STATE_RUNNING", [DEMO_BOT_ID]),
    ],
    [26 * HOUR_MS, "root", Type.EXECUTE_COMMAND, "help"],
    [
      27 * HOUR_MS + 30 * MINUTE_MS,
      "steve",
      Type.PLUGIN_RPC,
      demoPluginRpc("ClearMessages", "PERMISSION_DENIED"),
    ],
    [
      29 * HOUR_MS,
      "root",
      Type.BOT_DESIRED_STATE_CHANGE,
      demoBotChange("BOT_DESIRED_STATE_STOPPED", [DEMO_BOT_ID]),
    ],
    [50 * HOUR_MS, "steve", Type.EXECUTE_COMMAND, "stop"],
    [
      51 * HOUR_MS + 15 * MINUTE_MS,
      "steve",
      Type.BOT_RESTART,
      demoBotChange("BOT_DESIRED_STATE_RUNNING", [DEMO_BOT_ID]),
    ],
    [
      74 * HOUR_MS,
      "root",
      Type.BOT_DESIRED_STATE_CHANGE,
      demoBotChange("BOT_DESIRED_STATE_RUNNING", [DEMO_BOT_ID]),
    ],
    [
      75 * HOUR_MS + 40 * MINUTE_MS,
      "root",
      Type.EXECUTE_COMMAND,
      "plugins enable chat-logger",
    ],
  ] as const;
  return create(InstanceAuditLogResponseSchema, {
    entry: entries.map(([age, user, type, data], index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      user: demoAuditUsers[user],
      type,
      timestamp: create(TimestampSchema, {
        seconds: BigInt(Math.floor((now - age) / 1000)),
      }),
      data,
    })),
  });
}

export const demoInstancePlugins = [
  create(ServerPluginSchema, {
    id: "chat-logger",
    version: "1.0.0",
    description:
      "Logs all received chat messages to the terminal\nIncludes deduplication to prevent spamming the same message too often",
    author: "AlexProgrammerDE",
    license: "AGPL-3.0",
    website: "https://soulfiremc.com",
  }),
  create(ServerPluginSchema, {
    id: "disconnect-logger",
    version: "1.0.0",
    description:
      "Logs all bot disconnects to the terminal\nIncludes deduplication to prevent spamming the same disconnect message too often",
    author: "AlexProgrammerDE",
    license: "AGPL-3.0",
    website: "https://soulfiremc.com",
  }),
];

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- demo fixtures list only the fields that the demo screens read
export const demoInstanceSettings = [
  {
    id: "bot",
    pageName: "Bot Settings",
    entries: [
      { namespace: "bot", key: "address" },
      { namespace: "bot", key: "join-delay" },
      { namespace: "bot", key: "protocol-version" },
      { namespace: "bot", key: "read-timeout" },
      { namespace: "bot", key: "write-timeout" },
      { namespace: "bot", key: "connect-timeout" },
      { namespace: "bot", key: "resolve-srv" },
      { namespace: "bot", key: "concurrent-connects" },
      { namespace: "bot", key: "restore-on-reboot" },
      { namespace: "bot", key: "ignore-packet-handling-errors" },
    ],
    iconId: "bot",
  },
  {
    id: "account",
    pageName: "Account Settings",
    entries: [
      { namespace: "account", key: "shuffle-accounts" },
      { namespace: "account", key: "use-proxies-for-account-auth" },
      { namespace: "account", key: "account-import-concurrency" },
    ],
    iconId: "users",
  },
  {
    id: "proxy",
    pageName: "Proxy Settings",
    entries: [
      { namespace: "proxy", key: "bots-per-proxy" },
      { namespace: "proxy", key: "shuffle-proxies" },
      { namespace: "proxy", key: "proxy-check-address" },
      { namespace: "proxy", key: "proxy-check-concurrency" },
      { namespace: "proxy", key: "proxy-check-timeout" },
    ],
    iconId: "waypoints",
  },
  {
    id: "ai",
    pageName: "AI Settings",
    entries: [
      { namespace: "ai", key: "api-base-url" },
      { namespace: "ai", key: "api-key" },
      { namespace: "ai", key: "api-request-timeout" },
      { namespace: "ai", key: "api-max-retries" },
    ],
    iconId: "sparkles",
  },
  {
    id: "pathfinding",
    pageName: "Pathfinding Settings",
    entries: [
      { namespace: "pathfinding", key: "allow-breaking-undiggable" },
      { namespace: "pathfinding", key: "avoid-diagonal-squeeze" },
      { namespace: "pathfinding", key: "avoid-harmful-entities" },
      { namespace: "pathfinding", key: "max-enemy-penalty" },
      { namespace: "pathfinding", key: "break-block-penalty" },
      { namespace: "pathfinding", key: "place-block-penalty" },
      { namespace: "pathfinding", key: "expire-timeout" },
      { namespace: "pathfinding", key: "disable-pruning" },
    ],
    iconId: "route",
  },
  {
    id: "chat-logger",
    pageName: "Chat logger",
    entries: [
      { namespace: "chat-logger", key: "enabled" },
      { namespace: "chat-logger", key: "log-death-messages" },
      { namespace: "chat-logger", key: "deduplicate-amount" },
    ],
    iconId: "logs",
    owningPluginId: "chat-logger",
    enabledIdentifier: { namespace: "chat-logger", key: "enabled" },
  },
  {
    id: "disconnect-logger",
    pageName: "Disconnect logger",
    entries: [
      { namespace: "disconnect-logger", key: "enabled" },
      { namespace: "disconnect-logger", key: "deduplicate-amount" },
    ],
    iconId: "logs",
    owningPluginId: "disconnect-logger",
    enabledIdentifier: { namespace: "disconnect-logger", key: "enabled" },
  },
] as SettingsPage[];
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- demo fixtures list only the fields that the demo screens read
export const demoInstanceSettingsDefinitions = [
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "string",
      value: {
        uiName: "Address",
        description: "Address to connect to",
        def: "127.0.0.1:25565",
        inputType: StringSetting_InputType.TEXT,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "address" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "minMax",
      value: {
        min: 0,
        max: 2_147_483_647,
        step: 1,
        thousandSeparator: true,
        disabled: false,
        minEntry: {
          uiName: "Min Join Delay (ms)",
          description: "Minimum delay between joins in milliseconds",
          def: 1000,
          placeholder: "",
        },
        maxEntry: {
          uiName: "Max Join Delay (ms)",
          description: "Maximum delay between joins in milliseconds",
          def: 3000,
          placeholder: "",
        },
      },
    },
    id: { namespace: "bot", key: "join-delay" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "combo",
      value: {
        uiName: "Protocol Version",
        description: "Minecraft protocol version to use",
        options: [
          {
            id: "SPECIAL|898",
            displayName: "Bedrock 1.21.130 (Work in progress)",
            keywords: ["Bedrock 1.21.130", "898"],
            iconId: "brick-wall",
          },
          {
            id: "RELEASE|774",
            displayName: "1.21.11",
            keywords: ["1.21.11", "774"],
            iconId: "box",
          },
          {
            id: "RELEASE|773",
            displayName: "1.21.9-1.21.10",
            keywords: ["1.21.9", "1.21.10", "773"],
            iconId: "box",
          },
          {
            id: "RELEASE|772",
            displayName: "1.21.7-1.21.8",
            keywords: ["1.21.7", "1.21.8", "772"],
            iconId: "box",
          },
          {
            id: "RELEASE|771",
            displayName: "1.21.6",
            keywords: ["1.21.6", "771"],
            iconId: "box",
          },
          {
            id: "SPECIAL|1073742068",
            displayName: "25w14craftmine",
            keywords: ["25w14craftmine", "1073742068"],
            iconId: "ghost",
          },
          {
            id: "RELEASE|770",
            displayName: "1.21.5",
            keywords: ["1.21.5", "770"],
            iconId: "box",
          },
          {
            id: "RELEASE|769",
            displayName: "1.21.4",
            keywords: ["1.21.4", "769"],
            iconId: "box",
          },
          {
            id: "RELEASE|768",
            displayName: "1.21.2-1.21.3",
            keywords: ["1.21.2", "1.21.3", "768"],
            iconId: "box",
          },
          {
            id: "RELEASE|767",
            displayName: "1.21-1.21.1",
            keywords: ["1.21", "1.21.0", "1.21.1", "767"],
            iconId: "box",
          },
          {
            id: "RELEASE|766",
            displayName: "1.20.5-1.20.6",
            keywords: ["1.20.5", "1.20.6", "766"],
            iconId: "box",
          },
          {
            id: "RELEASE|765",
            displayName: "1.20.3-1.20.4",
            keywords: ["1.20.3", "1.20.4", "765"],
            iconId: "box",
          },
          {
            id: "RELEASE|764",
            displayName: "1.20.2",
            keywords: ["1.20.2", "764"],
            iconId: "box",
          },
          {
            id: "RELEASE|763",
            displayName: "1.20-1.20.1",
            keywords: ["1.20", "1.20.0", "1.20.1", "763"],
            iconId: "box",
          },
          {
            id: "RELEASE|762",
            displayName: "1.19.4",
            keywords: ["1.19.4", "762"],
            iconId: "box",
          },
          {
            id: "RELEASE|761",
            displayName: "1.19.3",
            keywords: ["1.19.3", "761"],
            iconId: "box",
          },
          {
            id: "RELEASE|760",
            displayName: "1.19.1-1.19.2",
            keywords: ["1.19.1", "1.19.2", "760"],
            iconId: "box",
          },
          {
            id: "RELEASE|759",
            displayName: "1.19",
            keywords: ["1.19", "759"],
            iconId: "box",
          },
          {
            id: "RELEASE|758",
            displayName: "1.18.2",
            keywords: ["1.18.2", "758"],
            iconId: "box",
          },
          {
            id: "RELEASE|757",
            displayName: "1.18-1.18.1",
            keywords: ["1.18", "1.18.0", "1.18.1", "757"],
            iconId: "box",
          },
          {
            id: "RELEASE|756",
            displayName: "1.17.1",
            keywords: ["1.17.1", "756"],
            iconId: "box",
          },
          {
            id: "RELEASE|755",
            displayName: "1.17",
            keywords: ["1.17", "755"],
            iconId: "box",
          },
          {
            id: "RELEASE|754",
            displayName: "1.16.4-1.16.5",
            keywords: ["1.16.4", "1.16.5", "754"],
            iconId: "box",
          },
          {
            id: "RELEASE|753",
            displayName: "1.16.3",
            keywords: ["1.16.3", "753"],
            iconId: "box",
          },
          {
            id: "RELEASE|751",
            displayName: "1.16.2",
            keywords: ["1.16.2", "751"],
            iconId: "box",
          },
          {
            id: "SPECIAL|803",
            displayName: "Combat Test 8c",
            keywords: ["Combat Test 8c", "803"],
            iconId: "ghost",
          },
          {
            id: "RELEASE|736",
            displayName: "1.16.1",
            keywords: ["1.16.1", "736"],
            iconId: "box",
          },
          {
            id: "RELEASE|735",
            displayName: "1.16",
            keywords: ["1.16", "735"],
            iconId: "box",
          },
          {
            id: "SPECIAL|709",
            displayName: "20w14infinite",
            keywords: ["20w14infinite", "709"],
            iconId: "ghost",
          },
          {
            id: "RELEASE|578",
            displayName: "1.15.2",
            keywords: ["1.15.2", "578"],
            iconId: "box",
          },
          {
            id: "RELEASE|575",
            displayName: "1.15.1",
            keywords: ["1.15.1", "575"],
            iconId: "box",
          },
          {
            id: "RELEASE|573",
            displayName: "1.15",
            keywords: ["1.15", "573"],
            iconId: "box",
          },
          {
            id: "RELEASE|498",
            displayName: "1.14.4",
            keywords: ["1.14.4", "498"],
            iconId: "box",
          },
          {
            id: "RELEASE|490",
            displayName: "1.14.3",
            keywords: ["1.14.3", "490"],
            iconId: "box",
          },
          {
            id: "RELEASE|485",
            displayName: "1.14.2",
            keywords: ["1.14.2", "485"],
            iconId: "box",
          },
          {
            id: "RELEASE|480",
            displayName: "1.14.1",
            keywords: ["1.14.1", "480"],
            iconId: "box",
          },
          {
            id: "RELEASE|477",
            displayName: "1.14",
            keywords: ["1.14", "477"],
            iconId: "box",
          },
          {
            id: "SPECIAL|1",
            displayName: "3D Shareware",
            keywords: ["3D Shareware", "1"],
            iconId: "ghost",
          },
          {
            id: "RELEASE|404",
            displayName: "1.13.2",
            keywords: ["1.13.2", "404"],
            iconId: "box",
          },
          {
            id: "RELEASE|401",
            displayName: "1.13.1",
            keywords: ["1.13.1", "401"],
            iconId: "box",
          },
          {
            id: "RELEASE|393",
            displayName: "1.13",
            keywords: ["1.13", "393"],
            iconId: "box",
          },
          {
            id: "RELEASE|340",
            displayName: "1.12.2",
            keywords: ["1.12.2", "340"],
            iconId: "box",
          },
          {
            id: "RELEASE|338",
            displayName: "1.12.1",
            keywords: ["1.12.1", "338"],
            iconId: "box",
          },
          {
            id: "RELEASE|335",
            displayName: "1.12",
            keywords: ["1.12", "335"],
            iconId: "box",
          },
          {
            id: "RELEASE|316",
            displayName: "1.11.1-1.11.2",
            keywords: ["1.11.1", "1.11.2", "316"],
            iconId: "box",
          },
          {
            id: "RELEASE|315",
            displayName: "1.11",
            keywords: ["1.11", "315"],
            iconId: "box",
          },
          {
            id: "RELEASE|210",
            displayName: "1.10.x",
            keywords: ["1.10", "1.10.0", "1.10.1", "1.10.2", "210"],
            iconId: "box",
          },
          {
            id: "RELEASE|110",
            displayName: "1.9.3-1.9.4",
            keywords: ["1.9.3", "1.9.4", "110"],
            iconId: "box",
          },
          {
            id: "RELEASE|109",
            displayName: "1.9.2",
            keywords: ["1.9.2", "109"],
            iconId: "box",
          },
          {
            id: "RELEASE|108",
            displayName: "1.9.1",
            keywords: ["1.9.1", "108"],
            iconId: "box",
          },
          {
            id: "RELEASE|107",
            displayName: "1.9",
            keywords: ["1.9", "107"],
            iconId: "box",
          },
          {
            id: "RELEASE|47",
            displayName: "1.8.x",
            keywords: [
              "1.8",
              "1.8.0",
              "1.8.1",
              "1.8.2",
              "1.8.3",
              "1.8.4",
              "1.8.5",
              "1.8.6",
              "1.8.7",
              "1.8.8",
              "1.8.9",
              "47",
            ],
            iconId: "box",
          },
          {
            id: "RELEASE|5",
            displayName: "1.7.6-1.7.10",
            keywords: ["1.7.6", "1.7.7", "1.7.8", "1.7.9", "1.7.10", "5"],
            iconId: "box",
          },
          {
            id: "RELEASE|4",
            displayName: "1.7.2-1.7.5",
            keywords: ["1.7.2", "1.7.3", "1.7.4", "1.7.5", "4"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|78",
            displayName: "1.6.4",
            keywords: ["1.6.4", "78"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|74",
            displayName: "1.6.2",
            keywords: ["1.6.2", "74"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|73",
            displayName: "1.6.1",
            keywords: ["1.6.1", "73"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|61",
            displayName: "1.5.2",
            keywords: ["1.5.2", "61"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|60",
            displayName: "1.5-1.5.1",
            keywords: ["1.5", "1.5.0", "1.5.1", "60"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|51",
            displayName: "1.4.6-1.4.7",
            keywords: ["1.4.6", "1.4.7", "51"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|49",
            displayName: "1.4.4-1.4.5",
            keywords: ["1.4.4", "1.4.5", "49"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|47",
            displayName: "1.4.2",
            keywords: ["1.4.2", "47"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|39",
            displayName: "1.3.1-1.3.2",
            keywords: ["1.3.1", "1.3.2", "39"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|29",
            displayName: "1.2.4-1.2.5",
            keywords: ["1.2.4", "1.2.5", "29"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|28",
            displayName: "1.2.1-1.2.3",
            keywords: ["1.2.1", "1.2.2", "1.2.3", "28"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|23",
            displayName: "1.1",
            keywords: ["1.1", "23"],
            iconId: "box",
          },
          {
            id: "RELEASE_INITIAL|22",
            displayName: "1.0.0-1.0.1",
            keywords: ["1.0", "1.0.0", "1.0.1", "22"],
            iconId: "box",
          },
          {
            id: "BETA_LATER|17",
            displayName: "b1.8-b1.8.1",
            keywords: ["b1.8", "b1.8.0", "b1.8.1", "17"],
            iconId: "test-tube",
          },
          {
            id: "BETA_LATER|14",
            displayName: "b1.7-b1.7.3",
            keywords: ["b1.7", "b1.7.0", "b1.7.1", "b1.7.2", "b1.7.3", "14"],
            iconId: "test-tube",
          },
          {
            id: "BETA_LATER|13",
            displayName: "b1.6-b1.6.6",
            keywords: [
              "b1.6",
              "b1.6.0",
              "b1.6.1",
              "b1.6.2",
              "b1.6.3",
              "b1.6.4",
              "b1.6.5",
              "b1.6.6",
              "13",
            ],
            iconId: "test-tube",
          },
          {
            id: "BETA_LATER|11",
            displayName: "b1.5-b1.5.2",
            keywords: ["b1.5", "b1.5.0", "b1.5.1", "b1.5.2", "11"],
            iconId: "test-tube",
          },
          {
            id: "BETA_LATER|10",
            displayName: "b1.4-b1.4.1",
            keywords: ["b1.4", "b1.4.0", "b1.4.1", "10"],
            iconId: "test-tube",
          },
          {
            id: "BETA_LATER|9",
            displayName: "b1.3-b1.3.1",
            keywords: ["b1.3", "b1.3.0", "b1.3.1", "9"],
            iconId: "test-tube",
          },
          {
            id: "BETA_LATER|8",
            displayName: "b1.2-b1.2.2",
            keywords: ["b1.2", "b1.2.0", "b1.2.1", "b1.2.2", "8"],
            iconId: "test-tube",
          },
          {
            id: "BETA_INITIAL|8",
            displayName: "b1.1.2",
            keywords: ["b1.1.2", "8"],
            iconId: "test-tube",
          },
          {
            id: "BETA_INITIAL|7",
            displayName: "b1.0-b1.1.1",
            keywords: ["b1.0", "b1.0.0", "b1.0.1", "7"],
            iconId: "test-tube",
          },
          {
            id: "ALPHA_LATER|6",
            displayName: "a1.2.3.5-a1.2.6",
            keywords: ["a1.2.3.5", "a1.2.3.6", "6"],
            iconId: "flask-conical",
          },
          {
            id: "ALPHA_LATER|5",
            displayName: "a1.2.3-a1.2.3.4",
            keywords: [
              "a1.2.3",
              "a1.2.3.0",
              "a1.2.3.1",
              "a1.2.3.2",
              "a1.2.3.3",
              "a1.2.3.4",
              "5",
            ],
            iconId: "flask-conical",
          },
          {
            id: "ALPHA_LATER|4",
            displayName: "a1.2.2",
            keywords: ["a1.2.2", "4"],
            iconId: "flask-conical",
          },
          {
            id: "ALPHA_LATER|3",
            displayName: "a1.2.0-a1.2.1.1",
            keywords: ["a1.2", "a1.2.0", "a1.2.1", "3"],
            iconId: "flask-conical",
          },
          {
            id: "ALPHA_LATER|2",
            displayName: "a1.1.0-a1.1.2.1",
            keywords: ["a1.1", "a1.1.0", "a1.1.1", "a1.1.2", "2"],
            iconId: "flask-conical",
          },
          {
            id: "ALPHA_LATER|1",
            displayName: "a1.0.17-a1.0.17.4",
            keywords: [
              "a1.0.17",
              "a1.0.17.0",
              "a1.0.17.1",
              "a1.0.17.2",
              "a1.0.17.3",
              "a1.0.17.4",
              "1",
            ],
            iconId: "flask-conical",
          },
          {
            id: "ALPHA_INITIAL|14",
            displayName: "a1.0.16-a1.0.16.2",
            keywords: ["a1.0.16", "a1.0.16.0", "a1.0.16.1", "a1.0.16.2", "14"],
            iconId: "flask-conical",
          },
          {
            id: "ALPHA_INITIAL|13",
            displayName: "a1.0.15",
            keywords: ["a1.0.15", "13"],
            iconId: "flask-conical",
          },
          {
            id: "SPECIAL|7",
            displayName: "c0.30 CPE",
            keywords: ["c0.30 CPE", "7"],
            iconId: "archive",
          },
          {
            id: "CLASSIC|7",
            displayName: "c0.28-c0.30",
            keywords: ["c0.28-c0.30", "7"],
            iconId: "archive",
          },
          {
            id: "CLASSIC|6",
            displayName: "c0.0.20a-c0.27",
            keywords: ["c0.0.20a-c0.27", "6"],
            iconId: "archive",
          },
          {
            id: "CLASSIC|5",
            displayName: "c0.0.19a-06",
            keywords: ["c0.0.19a-06", "5"],
            iconId: "archive",
          },
          {
            id: "CLASSIC|4",
            displayName: "c0.0.18a-02",
            keywords: ["c0.0.18a-02", "4"],
            iconId: "archive",
          },
          {
            id: "CLASSIC|3",
            displayName: "c0.0.16a-02",
            keywords: ["c0.0.16a-02", "3"],
            iconId: "archive",
          },
          {
            id: "CLASSIC|0",
            displayName: "c0.0.15a-1",
            keywords: ["c0.0.15a-1", "0"],
            iconId: "archive",
          },
        ],
        def: "RELEASE|774",
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "protocol-version" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "Read Timeout",
        description: "Read timeout in seconds",
        def: 30,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "read-timeout" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "Write Timeout",
        description: "Write timeout in seconds",
        def: 0,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "write-timeout" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "Connect Timeout",
        description: "Connect timeout in seconds",
        def: 30,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "connect-timeout" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "bool",
      value: {
        uiName: "Resolve SRV",
        description: "Try to resolve SRV records from the address",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "resolve-srv" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "int",
      value: {
        uiName: "Concurrent Connects",
        description: "Max amount of bots attempting to connect at once",
        def: 1,
        min: 1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "concurrent-connects" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "bool",
      value: {
        uiName: "Restore on Reboot",
        description:
          "Reconnect this bot when SoulFire starts if it was previously desired to be running.",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "restore-on-reboot" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "bool",
      value: {
        uiName: "Ignore Packet Handling Errors",
        description:
          'Sometimes a bot fails to process a packet. When that happens it disconnects due to "packet errors".\nWhen this option is turned on, SoulFire will ignore errors during the packet handling process and keep bots connected.\nThis might cause bots to have inconsistent world state though, so it could be detected by the server.',
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "bot", key: "ignore-packet-handling-errors" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "bool",
      value: {
        uiName: "Shuffle accounts",
        description:
          "This setting randomizes account order before bots connect.",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "account", key: "shuffle-accounts" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "bool",
      value: {
        uiName: "Use proxies for account auth",
        description:
          "SoulFire uses imported proxies for account authentication.\nOtherwise, the SoulFire server connects directly.",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "account", key: "use-proxies-for-account-auth" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "int",
      value: {
        uiName: "Account import concurrency",
        description:
          "SoulFire imports no more than this number of accounts at the same time when authentication requires credentials.",
        def: 3,
        min: 1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "account", key: "account-import-concurrency" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "int",
      value: {
        uiName: "Bots per proxy",
        description:
          "Maximum number of bots that can use one proxy. Use -1 for no limit.",
        def: -1,
        min: -1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "proxy", key: "bots-per-proxy" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "bool",
      value: {
        uiName: "Shuffle proxies",
        description: "This setting randomizes proxy order before bots connect.",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "proxy", key: "shuffle-proxies" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "string",
      value: {
        uiName: "Proxy check address",
        description:
          "What Minecraft server address to use to check if a proxy is working",
        def: "mc.hypixel.net",
        inputType: StringSetting_InputType.TEXT,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "proxy", key: "proxy-check-address" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "int",
      value: {
        uiName: "Proxy check concurrency",
        description: "Amount of proxies to check at the same time",
        def: 10,
        min: 1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "proxy", key: "proxy-check-concurrency" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "int",
      value: {
        uiName: "Proxy check timeout",
        description:
          "How long to wait for a proxy check response before considering it failed (seconds)",
        def: 30,
        min: 1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "proxy", key: "proxy-check-timeout" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "string",
      value: {
        uiName: "API Base URL",
        description:
          "API server base URL, can also be changed to other providers",
        def: "https://api.openai.com/v1",
        inputType: StringSetting_InputType.TEXT,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "ai", key: "api-base-url" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "string",
      value: {
        uiName: "API Key",
        description: "API key or none if using a custom provider",
        def: "",
        inputType: StringSetting_InputType.PASSWORD,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "ai", key: "api-key" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "API Request Timeout",
        description: "API request timeout (seconds)",
        def: 60,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "ai", key: "api-request-timeout" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "API Max Retries",
        description: "API request max retries",
        def: 5,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "ai", key: "api-max-retries" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "bool",
      value: {
        uiName: "Allow Breaking Undiggable",
        description:
          "Allow the bot to attempt breaking blocks that are normally undiggable (like bedrock)",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "allow-breaking-undiggable" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "bool",
      value: {
        uiName: "Avoid Diagonal Squeeze",
        description:
          "Prevent the bot from squeezing through diagonal gaps between blocks",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "avoid-diagonal-squeeze" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "bool",
      value: {
        uiName: "Avoid Harmful Entities",
        description:
          "Add a penalty to paths that go near harmful entities like hostile mobs",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "avoid-harmful-entities" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "Max Enemy Penalty",
        description:
          "Maximum cost penalty applied when pathfinding near hostile entities",
        def: 50,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "max-enemy-penalty" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "Break Block Penalty",
        description:
          "Cost penalty for breaking a block during pathfinding (higher values discourage breaking)",
        def: 2,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "break-block-penalty" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "Place Block Penalty",
        description:
          "Cost penalty for placing a block during pathfinding (higher values discourage placing)",
        def: 5,
        min: 0,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "place-block-penalty" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "int",
      value: {
        uiName: "Expire Timeout",
        description: "Maximum time in seconds before pathfinding gives up",
        def: 180,
        min: 1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "expire-timeout" },
  },
  {
    scope: SettingsPageEntryScopeType.BOT,
    type: {
      case: "bool",
      value: {
        uiName: "Disable Pruning",
        description:
          "This setting disables periodic pruning of the pathfinding search space. It can increase memory use.",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "pathfinding", key: "disable-pruning" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "bool",
      value: {
        uiName: "Log chat to terminal",
        description: "Log all received chat messages to the terminal",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "chat-logger", key: "enabled" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "bool",
      value: {
        uiName: "Additionally log death messages to terminal",
        description: "Log all death messages to the terminal",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "chat-logger", key: "log-death-messages" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "int",
      value: {
        uiName: "Deduplicate amount",
        description:
          "SoulFire logs the same message no more than this number of times within five seconds.",
        def: 1,
        min: 1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "chat-logger", key: "deduplicate-amount" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "bool",
      value: {
        uiName: "Log disconnects to terminal",
        description: "Log all bot disconnects to the terminal",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "disconnect-logger", key: "enabled" },
  },
  {
    scope: SettingsPageEntryScopeType.INSTANCE,
    type: {
      case: "int",
      value: {
        uiName: "Deduplicate amount",
        description:
          "SoulFire logs the same disconnect message no more than this number of times within five seconds.",
        def: 1,
        min: 1,
        max: 2_147_483_647,
        step: 1,
        placeholder: "",
        thousandSeparator: true,
        disabled: false,
      },
    },
    id: { namespace: "disconnect-logger", key: "deduplicate-amount" },
  },
] as SettingsDefinition[];

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- demo fixtures list only the fields that the demo screens read
export const demoServerSettings = [
  {
    id: "server",
    pageName: "Server Settings",
    entries: [
      { namespace: "server", key: "public-address" },
      { namespace: "server", key: "allow-creating-instances" },
      { namespace: "server", key: "allow-updating-self-username" },
      { namespace: "server", key: "allow-updating-self-email" },
      { namespace: "server", key: "allow-deleting-instances" },
      { namespace: "server", key: "allow-changing-instance-meta" },
      { namespace: "server", key: "email-type" },
      { namespace: "server", key: "smtp-host" },
      { namespace: "server", key: "smtp-port" },
      { namespace: "server", key: "smtp-username" },
      { namespace: "server", key: "smtp-password" },
      { namespace: "server", key: "smtp-type" },
      { namespace: "server", key: "smtp-from" },
    ],
    iconId: "server",
  },
  {
    id: "dev",
    pageName: "Developer Settings",
    entries: [
      { namespace: "dev", key: "soulfire-debug" },
      { namespace: "dev", key: "minecraft-debug" },
      { namespace: "dev", key: "netty-debug" },
      { namespace: "dev", key: "grpc-debug" },
      { namespace: "dev", key: "hibernate-debug" },
      { namespace: "dev", key: "via-debug" },
      { namespace: "dev", key: "other-debug" },
    ],
    iconId: "code",
  },
] as SettingsPage[];
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- demo fixtures list only the fields that the demo screens read
export const demoServerSettingsDefinitions = [
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "string",
      value: {
        uiName: "Public address",
        description:
          "The address clients on the internet use to connect to this SoulFire server.\nUsed for links in E-Mails and WebDAV.",
        def: "http://127.0.0.1:38765",
        inputType: StringSetting_InputType.TEXT,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "server", key: "public-address" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Allow creating projects",
        description: "Allow (non-admin) users to create projects.",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "server", key: "allow-creating-instances" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Allow updating self username",
        description: "Allow (non-admin) users to change their username.",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "server", key: "allow-updating-self-username" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Allow updating self email",
        description: "Allow (non-admin) users to change their email.",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "server", key: "allow-updating-self-email" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Allow deleting projects",
        description: "Allow the owner of a project to delete it.",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "server", key: "allow-deleting-instances" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Allow changing project details",
        description:
          "Allow the owner of a project to change the project name and icon.",
        def: true,
        disabled: false,
      },
    },
    id: { namespace: "server", key: "allow-changing-instance-meta" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "combo",
      value: {
        uiName: "Email Type",
        description: "SoulFire uses this method to deliver emails.",
        options: [
          {
            id: "CONSOLE",
            displayName: "Console",
            keywords: [],
            iconId: "logs",
          },
          { id: "SMTP", displayName: "SMTP", keywords: [], iconId: "mails" },
        ],
        def: "CONSOLE",
        disabled: false,
      },
    },
    id: { namespace: "server", key: "email-type" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "string",
      value: {
        uiName: "SMTP Host",
        description: "SMTP server host to use for sending emails.",
        def: "smtp.gmail.com",
        inputType: StringSetting_InputType.TEXT,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "server", key: "smtp-host" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "int",
      value: {
        uiName: "SMTP Port",
        description: "SMTP server port to use for sending emails.",
        def: 587,
        min: 1,
        max: 65_535,
        step: 1,
        placeholder: "",
        thousandSeparator: false,
        disabled: false,
      },
    },
    id: { namespace: "server", key: "smtp-port" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "string",
      value: {
        uiName: "SMTP Username",
        description: "Username to use for SMTP authentication.",
        def: "",
        inputType: StringSetting_InputType.TEXT,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "server", key: "smtp-username" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "string",
      value: {
        uiName: "SMTP Password",
        description: "Password to use for SMTP authentication.",
        def: "",
        inputType: StringSetting_InputType.PASSWORD,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "server", key: "smtp-password" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "combo",
      value: {
        uiName: "SMTP Type",
        description: "Type of encryption to use for SMTP.",
        options: [
          {
            id: "STARTTLS",
            displayName: "STARTTLS",
            keywords: [],
            iconId: "shield-check",
          },
          {
            id: "SSL_TLS",
            displayName: "SSL/TLS",
            keywords: [],
            iconId: "shield",
          },
          {
            id: "NONE",
            displayName: "None",
            keywords: [],
            iconId: "shield-off",
          },
        ],
        def: "STARTTLS",
        disabled: false,
      },
    },
    id: { namespace: "server", key: "smtp-type" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "string",
      value: {
        uiName: "SMTP From",
        description: "Email address to use as sender for emails.",
        def: "soulfire@gmail.com",
        inputType: StringSetting_InputType.TEXT,
        placeholder: "",
        minLength: 0,
        maxLength: 2_147_483_647,
        pattern: ".*",
        disabled: false,
      },
    },
    id: { namespace: "server", key: "smtp-from" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "SoulFire debug",
        description: "Enable SoulFire debug logging",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "dev", key: "soulfire-debug" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Minecraft debug",
        description: "Enable Minecraft debug logging",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "dev", key: "minecraft-debug" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Netty debug",
        description: "Enable Netty debug logging",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "dev", key: "netty-debug" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "gRPC debug",
        description: "Enable gRPC debug logging",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "dev", key: "grpc-debug" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Hibernate debug",
        description: "Enable Hibernate debug logging",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "dev", key: "hibernate-debug" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Via debug",
        description: "Enable Via* debug logging",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "dev", key: "via-debug" },
  },
  {
    scope: SettingsPageEntryScopeType.SERVER,
    type: {
      case: "bool",
      value: {
        uiName: "Other debug",
        description: "Enable other debug logging",
        def: false,
        disabled: false,
      },
    },
    id: { namespace: "dev", key: "other-debug" },
  },
] as SettingsDefinition[];

// A subset of the server's script nodes, so the demo editor can build a
// working graph and every starter template. Port IDs and defaults match the
// SoulFire server.
const execIn = create(PortDefinitionSchema, {
  id: "in",
  displayName: "In",
  portType: PortType.EXEC,
  description: "Execution input",
});
const execOut = create(PortDefinitionSchema, {
  id: "out",
  displayName: "Out",
  portType: PortType.EXEC,
  description: "Execution output",
});
const botIn = create(PortDefinitionSchema, {
  id: "bot",
  displayName: "Bot",
  portType: PortType.BOT,
  description:
    "The bot to use (auto-provided by execution context if not connected)",
});

function demoPort(
  id: string,
  displayName: string,
  portType: PortType,
  description: string,
  defaultValue?: string,
): PortDefinition {
  return create(PortDefinitionSchema, {
    id,
    displayName,
    portType,
    description,
    defaultValue,
  });
}

function demoBotListPort(description: string): PortDefinition {
  return create(PortDefinitionSchema, {
    id: "bots",
    displayName: "Bots",
    portType: PortType.LIST,
    elementType: PortType.BOT,
    description,
    typeDescriptor: create(TypeDescriptorSchema, {
      kind: {
        case: "parameterized",
        value: {
          base: PortType.LIST,
          params: [
            create(TypeDescriptorSchema, {
              kind: { case: "simple", value: PortType.BOT },
            }),
          ],
        },
      },
    }),
  });
}

// The server lets most nodes be muted. Branching nodes opt out.
function demoNode(
  init: MessageInitShape<typeof NodeTypeDefinitionSchema>,
): NodeTypeDefinition {
  return create(NodeTypeDefinitionSchema, { supportsMuting: true, ...init });
}

const demoCategoryRows: [string, string, string, string][] = [
  ["triggers", "Triggers", "zap", "Event triggers that start script execution"],
  ["actions", "Actions", "play", "Nodes that perform bot actions"],
  ["data", "Data", "database", "Nodes that read game data"],
  [
    "flow",
    "Flow Control",
    "git-branch",
    "Control execution flow and branching",
  ],
  ["logic", "Logic", "toggle-left", "Boolean logic operations"],
  ["math", "Math", "calculator", "Mathematical operations"],
  ["string", "String", "type", "Text manipulation operations"],
];

const demoCategories = demoCategoryRows.map(
  ([id, displayName, icon, description], sortOrder) =>
    create(CategoryDefinitionSchema, {
      id,
      displayName,
      icon,
      description,
      sortOrder,
    }),
);

const demoNodeTypeDefinitions = [
  demoNode({
    type: "trigger.on_join",
    displayName: "On player ready",
    description:
      "Fires when the bot has fully joined and the player is ready to interact",
    category: "triggers",
    icon: "log-in",
    isTrigger: true,
    keywords: ["On Join", "join", "connect", "login", "server", "spawn"],
    outputs: [
      execOut,
      demoPort("bot", "Bot", PortType.BOT, "The bot that joined"),
      demoPort(
        "serverAddress",
        "Server Address",
        PortType.STRING,
        "The server address",
      ),
      demoPort("username", "Username", PortType.STRING, "The bot's username"),
    ],
  }),
  demoNode({
    type: "trigger.on_chat",
    displayName: "On Chat",
    description: "Fires when a chat message is received",
    category: "triggers",
    icon: "message-square",
    isTrigger: true,
    keywords: ["chat", "message", "text", "say", "talk", "receive"],
    outputs: [
      execOut,
      demoPort("bot", "Bot", PortType.BOT, "The bot that received the message"),
      demoPort(
        "message",
        "Message",
        PortType.ANY,
        "The chat message component",
      ),
      demoPort(
        "messagePlainText",
        "Message (Plain Text)",
        PortType.STRING,
        "The chat message as plain text",
      ),
      demoPort(
        "timestamp",
        "Timestamp",
        PortType.NUMBER,
        "Timestamp when the message was received",
      ),
    ],
  }),
  demoNode({
    type: "trigger.on_death",
    displayName: "On Death",
    description: "Fires when the bot dies",
    category: "triggers",
    icon: "skull",
    isTrigger: true,
    keywords: ["death", "die", "dead", "killed", "respawn"],
    outputs: [
      execOut,
      demoPort("bot", "Bot", PortType.BOT, "The bot that died"),
      demoPort(
        "shouldRespawn",
        "Should Respawn",
        PortType.BOOLEAN,
        "Whether the bot should respawn",
      ),
    ],
  }),
  demoNode({
    type: "trigger.on_interval",
    displayName: "On Interval",
    description: "Fires at a configurable interval",
    category: "triggers",
    icon: "timer",
    isTrigger: true,
    keywords: ["interval", "timer", "repeat", "periodic", "schedule"],
    inputs: [
      demoPort(
        "intervalMs",
        "Interval (ms)",
        PortType.NUMBER,
        "Interval in milliseconds between executions",
        "1000",
      ),
    ],
    outputs: [
      execOut,
      demoPort(
        "executionCount",
        "Execution Count",
        PortType.NUMBER,
        "Number of times this trigger has fired",
      ),
    ],
  }),
  demoNode({
    type: "action.send_chat",
    displayName: "Send Chat",
    description: "Sends a chat message or command",
    category: "actions",
    icon: "send",
    keywords: ["chat", "message", "send", "say", "command"],
    inputs: [
      execIn,
      botIn,
      demoPort(
        "message",
        "Message",
        PortType.STRING,
        "The message to send",
        '""',
      ),
    ],
    outputs: [execOut],
  }),
  demoNode({
    type: "action.wait",
    displayName: "Wait",
    description:
      "Delays execution for a specified duration with optional random jitter",
    category: "actions",
    icon: "clock",
    isExpensive: true,
    keywords: ["wait", "delay", "sleep", "pause", "timer", "jitter"],
    inputs: [
      execIn,
      demoPort(
        "baseMs",
        "Duration (ms)",
        PortType.NUMBER,
        "Base delay in milliseconds",
        "1000",
      ),
      demoPort(
        "jitterMs",
        "Jitter (ms)",
        PortType.NUMBER,
        "Random jitter +/- this value (0 = no jitter)",
        "0",
      ),
    ],
    outputs: [
      execOut,
      demoPort("actualMs", "Actual (ms)", PortType.NUMBER, "Actual delay used"),
    ],
  }),
  demoNode({
    type: "action.respawn",
    displayName: "Respawn",
    description: "Respawns the bot after death",
    category: "actions",
    icon: "repeat",
    keywords: ["respawn", "death", "revive", "alive"],
    inputs: [execIn, botIn],
    outputs: [execOut],
  }),
  demoNode({
    type: "action.print",
    displayName: "Log message",
    description: "Logs a message for debugging purposes",
    category: "actions",
    icon: "terminal",
    keywords: ["Print", "print", "log", "debug", "console", "output"],
    inputs: [
      execIn,
      create(PortDefinitionSchema, {
        id: "message",
        displayName: "Message",
        portType: PortType.ANY,
        description: "The message to log",
        required: true,
      }),
      demoPort(
        "level",
        "Level",
        PortType.STRING,
        "Log level (debug, info, warn, error)",
        '"info"',
      ),
    ],
    outputs: [execOut],
  }),
  demoNode({
    type: "data.get_bots",
    displayName: "Get Bots",
    description: "Returns all connected bots in the instance",
    category: "data",
    icon: "users",
    keywords: ["bots", "all", "list", "connections"],
    inputs: [execIn],
    outputs: [execOut, demoBotListPort("List of all connected bots")],
  }),
  demoNode({
    type: "data.get_health",
    displayName: "Get Health",
    description: "Gets the bot's current health and max health",
    category: "data",
    icon: "heart",
    keywords: ["health", "hp", "hearts", "life"],
    inputs: [execIn, botIn],
    outputs: [
      execOut,
      demoPort("health", "Health", PortType.NUMBER, "Current health"),
      demoPort("maxHealth", "Max Health", PortType.NUMBER, "Maximum health"),
    ],
  }),
  demoNode({
    type: "flow.branch",
    displayName: "Branch",
    description: "Branches execution based on a boolean condition",
    category: "flow",
    icon: "git-branch",
    supportsMuting: false,
    keywords: ["branch", "if", "condition", "switch", "split"],
    inputs: [
      execIn,
      demoPort(
        "condition",
        "Condition",
        PortType.BOOLEAN,
        "Condition to evaluate",
        "false",
      ),
    ],
    outputs: [
      demoPort(
        "exec_true",
        "True",
        PortType.EXEC,
        "Executes if condition is true",
      ),
      demoPort(
        "exec_false",
        "False",
        PortType.EXEC,
        "Executes if condition is false",
      ),
    ],
  }),
  demoNode({
    type: "flow.foreach_bot",
    displayName: "For Each Bot",
    description: "Iterates over each bot in a list",
    category: "flow",
    icon: "users-round",
    supportsMuting: false,
    keywords: ["foreach", "bot", "iterate", "loop"],
    inputs: [execIn, demoBotListPort("List of bots to iterate")],
    outputs: [
      demoPort("exec_loop", "Loop", PortType.EXEC, "Executes for each bot"),
      demoPort(
        "exec_done",
        "Done",
        PortType.EXEC,
        "Executes when iteration completes",
      ),
      demoPort("bot", "Bot", PortType.BOT, "Current bot in iteration"),
      demoPort("index", "Index", PortType.NUMBER, "Current bot index"),
    ],
  }),
  demoNode({
    type: "logic.compare",
    displayName: "Compare",
    description: "Compares two values using a specified operator",
    category: "logic",
    icon: "scale",
    keywords: ["compare", "equal", "greater", "less", "equals"],
    inputs: [
      demoPort("a", "A", PortType.NUMBER, "First value", "0"),
      demoPort("b", "B", PortType.NUMBER, "Second value", "0"),
      demoPort(
        "operator",
        "Operator",
        PortType.STRING,
        "Comparison operator (==, !=, <, >, <=, >=)",
        '"=="',
      ),
    ],
    outputs: [
      demoPort("result", "Result", PortType.BOOLEAN, "Comparison result"),
    ],
  }),
  demoNode({
    type: "logic.not",
    displayName: "Not",
    description: "Inverts a boolean value",
    category: "logic",
    icon: "x",
    keywords: ["not", "negate", "invert", "logic"],
    inputs: [
      demoPort(
        "value",
        "Value",
        PortType.BOOLEAN,
        "Boolean to negate",
        "false",
      ),
    ],
    outputs: [demoPort("result", "Result", PortType.BOOLEAN, "NOT value")],
  }),
  demoNode({
    type: "math.add",
    displayName: "Add",
    description: "Adds two numbers together",
    category: "math",
    icon: "plus",
    keywords: ["add", "plus", "sum", "arithmetic"],
    inputs: [
      demoPort("a", "A", PortType.NUMBER, "First number", "0"),
      demoPort("b", "B", PortType.NUMBER, "Second number", "0"),
    ],
    outputs: [demoPort("result", "Result", PortType.NUMBER, "Sum of A and B")],
  }),
  demoNode({
    type: "math.random",
    displayName: "Random",
    description: "Generates a random number within a range",
    category: "math",
    icon: "shuffle",
    keywords: ["random", "rand", "chance", "dice"],
    inputs: [
      demoPort("min", "Min", PortType.NUMBER, "Minimum value", "0"),
      demoPort("max", "Max", PortType.NUMBER, "Maximum value", "1"),
    ],
    outputs: [
      demoPort(
        "result",
        "Result",
        PortType.NUMBER,
        "Random number between min and max",
      ),
    ],
  }),
  demoNode({
    type: "string.contains",
    displayName: "String Contains",
    description: "Checks if a string contains a substring",
    category: "string",
    icon: "text-search",
    keywords: ["string", "contains", "includes", "has", "search", "find"],
    inputs: [
      demoPort(
        "text",
        "Text",
        PortType.STRING,
        "Input string to search in",
        '""',
      ),
      demoPort(
        "search",
        "Search",
        PortType.STRING,
        "Substring to search for",
        '""',
      ),
      demoPort(
        "ignoreCase",
        "Ignore Case",
        PortType.BOOLEAN,
        "Whether to ignore case when searching",
        "false",
      ),
    ],
    outputs: [
      demoPort(
        "result",
        "Result",
        PortType.BOOLEAN,
        "True if text contains search string",
      ),
    ],
  }),
];

const ALL_PORT_TYPES = [
  PortType.ANY,
  PortType.NUMBER,
  PortType.STRING,
  PortType.BOOLEAN,
  PortType.VECTOR3,
  PortType.BOT,
  PortType.LIST,
  PortType.EXEC,
  PortType.BLOCK,
  PortType.ENTITY,
  PortType.ITEM,
  PortType.MAP,
  PortType.SET,
  PortType.COLLECTION,
];

// Mirrors the server's type compatibility table: which source types each
// target type accepts.
function demoCompatibleFrom(target: PortType): PortType[] {
  const result = new Set<PortType>();
  if (target !== PortType.EXEC && target !== PortType.ANY) {
    result.add(PortType.ANY);
  }
  if (target === PortType.STRING || target === PortType.ANY) {
    for (const source of ALL_PORT_TYPES) {
      if (source !== PortType.EXEC && source !== target) result.add(source);
    }
  }
  const extra: Partial<Record<PortType, PortType[]>> = {
    [PortType.NUMBER]: [PortType.STRING, PortType.BOOLEAN],
    [PortType.BOOLEAN]: [PortType.NUMBER, PortType.STRING],
    [PortType.VECTOR3]: [PortType.LIST, PortType.MAP, PortType.SET],
    [PortType.LIST]: [PortType.SET, PortType.COLLECTION],
    [PortType.SET]: [PortType.LIST, PortType.COLLECTION],
    [PortType.COLLECTION]: [PortType.LIST, PortType.SET, PortType.COLLECTION],
  };
  for (const source of extra[target] ?? []) result.add(source);
  return [...result];
}

const demoPortTypeDisplay: [PortType, string, string, HandleShape][] = [
  [PortType.EXEC, "#ffffff", "Execution", HandleShape.SQUARE],
  [PortType.NUMBER, "#22c55e", "Number", HandleShape.CIRCLE],
  [PortType.BOOLEAN, "#ef4444", "Boolean", HandleShape.CIRCLE],
  [PortType.STRING, "#eab308", "String", HandleShape.CIRCLE],
  [PortType.VECTOR3, "#3b82f6", "Vector3", HandleShape.CIRCLE],
  [PortType.ENTITY, "#a855f7", "Entity", HandleShape.CIRCLE],
  [PortType.BOT, "#f97316", "Bot", HandleShape.CIRCLE],
  [PortType.BLOCK, "#06b6d4", "Block", HandleShape.CIRCLE],
  [PortType.ITEM, "#ec4899", "Item", HandleShape.CIRCLE],
  [PortType.LIST, "#8b5cf6", "List", HandleShape.CIRCLE],
  [PortType.MAP, "#14b8a6", "Map", HandleShape.DIAMOND],
  [PortType.SET, "#0ea5e9", "Set", HandleShape.DIAMOND],
  [PortType.COLLECTION, "#6366f1", "Collection", HandleShape.DIAMOND],
  [PortType.ANY, "#6b7280", "Any", HandleShape.CIRCLE],
];

export const demoNodeTypes: GetNodeTypesResponse = create(
  GetNodeTypesResponseSchema,
  {
    nodeTypes: demoNodeTypeDefinitions,
    categories: demoCategories,
    portTypeMetadata: demoPortTypeDisplay.map(
      ([portType, color, displayName, handleShape]) =>
        create(PortTypeMetadataSchema, {
          portType,
          color,
          displayName,
          handleShape,
          edgeStyle:
            portType === PortType.EXEC ? EdgeStyle.ANIMATED : EdgeStyle.DEFAULT,
          compatibleFrom: demoCompatibleFrom(portType),
        }),
    ),
  },
);
