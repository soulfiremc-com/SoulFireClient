import { PostHog } from "posthog-js";
import type * as AppPostHog from "@/lib/posthog";
import { createAnalyticsConsent } from "@/lib/analytics-consent";

// Storybook replaces `@/lib/posthog` with this module. The committed `.env`
// configures the production PostHog project, and stories must not send events
// or fetch feature flags from it. This client is never initialized, so it
// makes no requests, and the app treats analytics as not configured.

const client = new PostHog();

export const isPostHogConfigured: typeof AppPostHog.isPostHogConfigured = false;

export const analyticsConsent: typeof AppPostHog.analyticsConsent =
  createAnalyticsConsent(client, isPostHogConfigured);

export const captureEvent: typeof AppPostHog.captureEvent = () => false;

export const reportBotStart: typeof AppPostHog.reportBotStart = () => {};

export default client;
