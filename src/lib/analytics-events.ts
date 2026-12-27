import { Option, Schema } from "effect";
import { encodeJson } from "@/lib/json.ts";
import type { AnalyticsConsentStatus } from "./analytics-consent";
import type { SdkProjectCheckResult } from "./sdk-project-check";
import type { BotFailureKind } from "@/lib/bot-fleet.ts";
import type {
  LocalServerStartEvent,
  LocalServerStartProperties,
} from "@/lib/local-server-analytics.ts";
import type {
  ProductMeasurementEvent,
  ProductMeasurementProperties,
} from "@/lib/product-activation.ts";
import type { GenerateAccountsMode } from "@/lib/types.ts";
import type {
  WelcomeAccounts,
  WelcomeGoal,
  WelcomeStep,
} from "@/lib/welcome.ts";
import type { WelcomeSetupStage } from "@/lib/welcome-setup.ts";

type NoProperties = Record<string, never>;

export type BotStartSource = "controls" | "setup_guide" | "welcome";

export type OutboundLinkCategory =
  | "proxy"
  | "account"
  | "sponsor"
  | "social"
  | "docs"
  | "other";

/** Shared across SoulFire projects. See `outbound_link_clicked` in the spec. */
export interface OutboundLinkClickedProperties {
  /** Stable slug of the linked partner, such as a provider id. */
  partner_id: string | null;
  link_domain: string;
  category: OutboundLinkCategory;
  /** Where the link sits in the app, such as `titlebar` or `account_providers`. */
  placement: string;
  /** 1-based position in a list of choices. */
  position: number | null;
  in_stock: boolean | null;
  is_affiliate: boolean;
}

/** Where imported accounts or proxies came from. */
export type ResourceImportSource = "manual" | "provider";

/**
 * Every custom event the client sends, with its properties. Captures go
 * through `captureEvent`, so names and properties stay consistent. Never put
 * account names, tokens, server addresses, or proxy credentials here.
 */
export type AnalyticsEvents = Record<
  ProductMeasurementEvent,
  ProductMeasurementProperties
> &
  Record<LocalServerStartEvent, LocalServerStartProperties> & {
    bot_start_completed: { bot_count: number; source: BotStartSource };
    bot_restart_completed: { bot_count: number };
    bot_stop_completed: { bot_count: number };
    /** The first time this device starts bots in a project. */
    instance_first_bot_started: { bot_count: number; source: BotStartSource };
    accounts_generated: {
      account_count: number;
      generation_mode: GenerateAccountsMode;
    };
    accounts_imported: {
      source: ResourceImportSource;
      /** The provider id for provider imports. */
      partner_id: string | null;
      /** The credential format, such as `offline` or `microsoft_java_device_code`. */
      account_type: string;
      account_count: number;
      failed_count: number;
    };
    proxies_imported: {
      source: ResourceImportSource;
      partner_id: string | null;
      /** `http`, `socks4`, `socks5`, `uri`, or `mixed`. */
      proxy_type: string;
      proxy_count: number;
      skipped_count: number;
      duplicate_count: number;
    };
    instance_created: { source?: "first_run" | "welcome" };
    instance_duplicated: NoProperties;
    instance_deleted: NoProperties;
    script_created: { source?: "template" };
    script_deleted: NoProperties;
    script_paused: NoProperties;
    script_resumed: NoProperties;
    outbound_link_clicked: OutboundLinkClickedProperties;
    /** First observed desktop shell render in this local profile, before server sign-in. */
    desktop_first_launch_observed: {
      release_version: string;
      operating_system: "windows" | "macos" | "linux" | "other";
      architecture: "x64" | "arm64" | "other";
      measurement_version: 1;
    };
    /** Project read in the app. A local script has its own connection. */
    sdk_project_checked: { result: SdkProjectCheckResult };
    welcome_viewed: NoProperties;
    welcome_server_switched: NoProperties;
    welcome_step_completed: { step: WelcomeStep; goal: WelcomeGoal };
    welcome_skipped: {
      step: WelcomeStep;
      server_ready: boolean;
    };
    welcome_completed: {
      goal: WelcomeGoal;
      accounts: WelcomeAccounts | null;
      bot_count: number;
      duration_ms: number;
    };
    welcome_setup_failed: { goal: WelcomeGoal; stage: WelcomeSetupStage };
    welcome_first_bot_connected: { wait_ms: number };
    welcome_first_bot_failed: { kind: BotFailureKind; wait_ms: number };
    welcome_first_bot_slow: { wait_ms: number };
  };

export type AnalyticsEventName = keyof AnalyticsEvents;

/** Events whose properties are all optional may leave them out. */
export type AnalyticsEventArgs<
  Event extends AnalyticsEventName,
  Options,
> = NoProperties extends AnalyticsEvents[Event]
  ? [properties?: AnalyticsEvents[Event], options?: Options]
  : [properties: AnalyticsEvents[Event], options?: Options];

const ACCOUNT_PATHS = /^\/(get-accounts|accounts)(\/|$)/u;
const PROXY_PATHS = /^\/(get-proxies|proxies)(\/|$)/u;

function soulFireCategory(host: string, path: string): OutboundLinkCategory {
  if (host === "py.soulfiremc.com" || host === "ts.soulfiremc.com") {
    return "docs";
  }
  if (ACCOUNT_PATHS.test(path)) return "account";
  if (PROXY_PATHS.test(path)) return "proxy";
  if (path === "/docs" || path.startsWith("/docs/")) return "docs";
  if (path === "/discord" || path.startsWith("/discord/")) return "social";
  return "other";
}

const SOCIAL_HOSTS = new Set([
  "discord.gg",
  "discord.com",
  "github.com",
  "youtube.com",
  "x.com",
  "twitter.com",
]);

/**
 * The domain and category of a link that leaves the app. Only the host is
 * kept, so paths and query strings with tokens never reach analytics.
 */
export function describeOutboundLink(href: string): {
  link_domain: string;
  category: OutboundLinkCategory;
} | null {
  const url = URL.parse(href);
  if (!url) return null;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.replace(/^www\./u, "");
  if (host === "soulfiremc.com" || host.endsWith(".soulfiremc.com")) {
    return {
      link_domain: host,
      category: soulFireCategory(host, url.pathname),
    };
  }
  return {
    link_domain: host,
    category: SOCIAL_HOSTS.has(host) ? "social" : "other",
  };
}

/** What a link adds to `outbound_link_clicked`. Placement is required. */
export interface OutboundLinkTracking {
  placement: string;
  partnerId?: string | null;
  category?: OutboundLinkCategory;
  position?: number | null;
  inStock?: boolean | null;
  isAffiliate?: boolean;
}

export function outboundLinkProperties(
  href: string,
  tracking: OutboundLinkTracking | undefined,
): OutboundLinkClickedProperties | null {
  const link = describeOutboundLink(href);
  if (link === null) return null;
  return {
    partner_id: tracking?.partnerId ?? null,
    link_domain: link.link_domain,
    category: tracking?.category ?? link.category,
    placement:
      tracking?.placement ??
      new URL(href).searchParams.get("utm_campaign") ??
      "unspecified",
    position: tracking?.position ?? null,
    in_stock: tracking?.inStock ?? null,
    is_affiliate: tracking?.isAffiliate ?? false,
  };
}

const FIRST_DESKTOP_LAUNCH_KEY = "soulfire-desktop-launch-observed-v1";

/** Record one consented observation per profile, independently of bot activation. */
export function observeDesktopLaunch({
  system,
  consent,
  storage,
  excluded,
  version,
  capture,
}: {
  system: { platformName: string; archName: string } | null;
  consent: AnalyticsConsentStatus;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined;
  excluded: () => boolean;
  version: string;
  capture: (
    properties: AnalyticsEvents["desktop_first_launch_observed"],
  ) => boolean;
}): boolean {
  if (!system || !storage || consent === "pending") return false;
  return Option.getOrElse(
    Option.liftThrowable(() => {
      if (consent === "denied") {
        storage.removeItem(FIRST_DESKTOP_LAUNCH_KEY);
        return false;
      }
      if (excluded() || storage.getItem(FIRST_DESKTOP_LAUNCH_KEY) !== null)
        return false;
      const { platformName, archName } = system;
      const operatingSystem =
        platformName === "win32"
          ? "windows"
          : platformName === "darwin"
            ? "macos"
            : platformName === "linux"
              ? "linux"
              : "other";
      // Never submit an event that we cannot deduplicate. A rejected capture
      // releases the marker so a later successful launch can still count.
      storage.setItem(FIRST_DESKTOP_LAUNCH_KEY, "1");
      const accepted = Option.getOrElse(
        Option.liftThrowable(() =>
          capture({
            operating_system: operatingSystem,
            architecture:
              archName === "arm64" || archName === "x64" ? archName : "other",
            release_version: version,
            measurement_version: 1,
          }),
        )(),
        () => false,
      );
      if (!accepted) storage.removeItem(FIRST_DESKTOP_LAUNCH_KEY);
      return accepted;
    })(),
    () => false,
  );
}

const FIRST_BOT_START_KEY = "soulfire-instance-first-bot-started-v1";
const decodeStartedInstances = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

/**
 * Records that this device started bots in a project, and returns whether it
 * was the first time. Only the project id is stored, and only locally.
 */
export function markFirstBotStart(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  instanceId: string,
): boolean {
  if (storage === undefined || instanceId === "") return false;
  // Without storage, the event cannot tell a first start from a later one.
  return Option.getOrElse(
    Option.liftThrowable(() => {
      const raw = storage.getItem(FIRST_BOT_START_KEY);
      // A damaged value starts over, which can report one start twice.
      const started =
        raw === null
          ? []
          : Option.getOrElse(decodeStartedInstances(raw), () => []);
      if (started.includes(instanceId)) return false;
      const text = encodeJson([...started, instanceId]);
      if (Option.isNone(text)) return false;
      storage.setItem(FIRST_BOT_START_KEY, text.value);
      return true;
    })(),
    () => false,
  );
}

/** A proxy type label for a batch, or `mixed` when it holds several types. */
export function proxyBatchType(types: readonly string[]): string {
  const unique = new Set(types.map((type) => type.toLowerCase()));
  if (unique.size === 1) return [...unique][0] ?? "mixed";
  return "mixed";
}
