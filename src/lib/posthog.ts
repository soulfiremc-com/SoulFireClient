import { Option } from "effect";
import { type CaptureOptions, posthog } from "posthog-js";
import {
  analyticsConsentConfig,
  createAnalyticsConsent,
} from "@/lib/analytics-consent";
import {
  type AnalyticsEventArgs,
  type AnalyticsEventName,
  type BotStartSource,
  markFirstBotStart,
} from "@/lib/analytics-events";
import { resetLegacyAnalyticsIdentity } from "@/lib/analytics-identity";
import { filterExpectedExceptions } from "@/lib/error-reporting";

const projectToken = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST;

export const isPostHogConfigured = Boolean(projectToken && host);
export const analyticsConsent = createAnalyticsConsent(
  posthog,
  isPostHogConfigured,
);

if (!projectToken || !host) {
  if (import.meta.env.DEV) {
    const missingVariable = projectToken
      ? "VITE_PUBLIC_POSTHOG_HOST"
      : "VITE_PUBLIC_POSTHOG_PROJECT_TOKEN";

    // oxlint-disable-next-line effect-native/no-throw -- Fail fast at module initialization when development analytics configuration is incomplete.
    throw new Error(
      `${missingVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingVariable} is configured`,
    );
  }
} else {
  posthog.init(projectToken, {
    ...analyticsConsentConfig,
    api_host: host,
    ui_host: "https://eu.posthog.com",
    // Dev builds report HMR and Vite client errors that never reach users.
    capture_exceptions: !import.meta.env.DEV,
    before_send: filterExpectedExceptions,
    debug: import.meta.env.DEV,
    defaults: "2026-01-30",
    loaded: (client) => {
      client.register({
        app_version: APP_VERSION,
        app_environment: APP_ENVIRONMENT,
      });
      resetLegacyAnalyticsIdentity(client, () => {
        analyticsConsent.resetIdentity(true);
      });
      analyticsConsent.synchronize();
    },
  });
}

/**
 * Sends a custom event from the typed catalog in `analytics-events.ts`.
 * Returns whether PostHog accepted it. Consent is enforced by PostHog itself.
 */
export function captureEvent<Event extends AnalyticsEventName>(
  event: Event,
  ...[properties, options]: AnalyticsEventArgs<Event, CaptureOptions>
): boolean {
  if (!isPostHogConfigured) return false;
  return posthog.capture(event, { ...properties }, options) !== undefined;
}

function localStorageOrUndefined() {
  // Some privacy settings block storage access.
  return Option.getOrUndefined(
    Option.liftThrowable(() => globalThis.localStorage)(),
  );
}

/**
 * Reports started bots. The first start of a project on this device also
 * sends `instance_first_bot_started`, which marks the end of project setup.
 */
export function reportBotStart(
  instanceId: string,
  botCount: number,
  source: BotStartSource,
) {
  if (botCount <= 0) return;
  const properties = { bot_count: botCount, source };
  if (!captureEvent("bot_start_completed", properties)) return;
  if (markFirstBotStart(localStorageOrUndefined(), instanceId)) {
    captureEvent("instance_first_bot_started", properties);
  }
}

export default posthog;
