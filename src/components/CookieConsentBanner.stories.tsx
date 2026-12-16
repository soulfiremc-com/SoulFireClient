import { prepareReport } from "@/lib/error-reporting";
import { Effect } from "effect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { PostHog, type CaptureResult } from "posthog-js";
import { useState, useSyncExternalStore } from "react";
import { expect } from "storybook/test";
import { Button } from "@/components/ui/button";
import {
  analyticsConsentConfig,
  createAnalyticsConsent,
} from "@/lib/analytics-consent";
import { stringifyJson } from "@/lib/json";
import { CookieConsentBanner } from "./cookie-consent-banner";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const token = "phc_soulfire_consent_test";
const persistenceKey = `ph_${token}_posthog`;
let client: PostHog;
let consent: ReturnType<typeof createAnalyticsConsent>;
let events: CaptureResult[];

function initializeClient() {
  client = new PostHog();
  consent = createAnalyticsConsent(client, true);
  client.init(token, {
    ...analyticsConsentConfig,
    api_host: "https://analytics.invalid",
    defaults: "2026-01-30",
    advanced_disable_flags: true,
    opt_out_useragent_filter: true,
    disable_external_dependency_loading: true,
    disable_session_recording: true,
    disable_surveys: true,
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_exceptions: false,
    cross_subdomain_cookie: false,
    loaded: () => {
      consent.synchronize();
    },
    before_send: (event) => {
      // Inspect SDK payloads without sending analytics from tests.
      const report = prepareReport(event);
      if (report) events.push(report);
      return null;
    },
  });
}

function ConsentExample() {
  const status = useSyncExternalStore(consent.subscribe, consent.getStatus);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        Cookie preferences
      </Button>
      <p>Consent: {status}</p>
      {(status === "pending" || open) && (
        <CookieConsentBanner
          onAccept={() => {
            consent.setConsent(true);
            setOpen(false);
          }}
          onDecline={() => {
            consent.setConsent(false);
            setOpen(false);
          }}
          onClose={
            status === "pending"
              ? undefined
              : () => {
                  setOpen(false);
                }
          }
        />
      )}
    </>
  );
}

const meta = {
  title: "Privacy/Cookie consent",
  component: ConsentExample,
  beforeEach: () => {
    // The preview clears storage. PostHog can also persist to a cookie.
    // oxlint-disable-next-line unicorn/no-document-cookie -- Preserve cookie access on browsers without the Cookie Store API.
    document.cookie = `${persistenceKey}=; path=/; max-age=0`;
    events = [];
    initializeClient();
    return () =>
      runStoryEffect(
        Effect.gen(function* () {
          yield* perform(() => client.shutdown());
          // oxlint-disable-next-line unicorn/no-document-cookie -- Preserve cookie access on browsers without the Cookie Store API.
          document.cookie = `${persistenceKey}=; path=/; max-age=0`;
        }),
      );
  },
} satisfies Meta<typeof ConsentExample>;
export default meta;
type Story = StoryObj<typeof meta>;

export const PendingThenDeclined: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    yield* perform(() =>
      expect(
        canvas.getByRole("region", { name: "Analytics cookies" }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.queryByRole("button", { name: "Close" })).toBeNull(),
    );
    client.capture("before_choice");
    client.identify("private-user", { email: "private@example.com" });
    yield* perform(() => expect(events).toEqual([]));
    yield* perform(() =>
      expect(localStorage.getItem(persistenceKey)).toBeNull(),
    );
    yield* perform(() => expect(document.cookie).not.toContain(persistenceKey));

    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Decline" })),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("region", { name: "Analytics cookies" }),
      ).toBeNull(),
    );
    yield* perform(() => expect(consent.getStatus()).toBe("denied"));
    client.capture("after_decline");
    client.identify("private-user", { email: "private@example.com" });
    yield* perform(() =>
      expect(events.map((event) => event.event)).toEqual(["after_decline"]),
    );
    yield* perform(() =>
      expect(events[0]?.properties["distinct_id"]).toBe("$posthog_cookieless"),
    );
    yield* perform(() =>
      expect(events[0]?.properties["$process_person_profile"]).toBe(false),
    );
    client.capture("$exception", {
      $exception_list: [{ type: "Error", value: "private-user" }],
    });
    yield* perform(() =>
      expect(events.at(-1)?.properties).toMatchObject({
        $cookieless_mode: true,
        distinct_id: "$posthog_cookieless",
        $host: location.host,
        $raw_user_agent: navigator.userAgent,
      }),
    );
    yield* perform(() =>
      expect(stringifyJson(events)).not.toContain("private-user"),
    );
    yield* perform(() =>
      expect(stringifyJson(events)).not.toContain("private@example.com"),
    );
    yield* perform(() =>
      expect(localStorage.getItem(persistenceKey)).toBeNull(),
    );
    yield* perform(() => expect(document.cookie).not.toContain(persistenceKey));

    yield* perform(() => client.shutdown());
    initializeClient();
    yield* perform(() => expect(consent.getStatus()).toBe("denied"));
    client.identify("private-user");
    client.capture("after_reload");
    yield* perform(() =>
      expect(events.at(-1)?.properties["distinct_id"]).toBe(
        "$posthog_cookieless",
      ),
    );
    yield* perform(() =>
      expect(localStorage.getItem(persistenceKey)).toBeNull(),
    );
  }),
};

export const AcceptAndRemember: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Accept" })),
    );
    yield* perform(() => expect(consent.getStatus()).toBe("granted"));
    yield* perform(() =>
      expect(
        canvas.queryByRole("region", { name: "Analytics cookies" }),
      ).toBeNull(),
    );
    client.identify("consenting-user", { email: "allowed@example.com" });
    client.capture("after_accept");
    yield* perform(() =>
      expect(events.at(-1)?.properties["distinct_id"]).toBe("consenting-user"),
    );
    yield* perform(() =>
      expect(localStorage.getItem(persistenceKey)).not.toBeNull(),
    );

    consent.resetIdentity();
    yield* perform(() => expect(consent.getStatus()).toBe("granted"));
    yield* perform(() =>
      expect(client.get_distinct_id()).not.toBe("consenting-user"),
    );
    yield* perform(() => client.shutdown());
    initializeClient();
    yield* perform(() => expect(consent.getStatus()).toBe("granted"));
    client.identify("consenting-user");
    yield* perform(() =>
      expect(client.get_distinct_id()).toBe("consenting-user"),
    );
  }),
};

export const WithdrawConsent: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Accept" })),
    );
    client.identify("previous-user", { email: "previous@example.com" });
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Cookie preferences" }),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Close" })),
    );
    yield* perform(() => expect(consent.getStatus()).toBe("granted"));
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Cookie preferences" }),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Decline" })),
    );
    events = [];
    client.identify("previous-user", { email: "previous@example.com" });
    client.capture("after_withdrawal");
    yield* perform(() => expect(consent.getStatus()).toBe("denied"));
    yield* perform(() =>
      expect(events.map((event) => event.event)).toEqual(["after_withdrawal"]),
    );
    yield* perform(() =>
      expect(events[0]?.properties["distinct_id"]).toBe("$posthog_cookieless"),
    );
    yield* perform(() =>
      expect(stringifyJson(events)).not.toContain("previous-user"),
    );
    yield* perform(() =>
      expect(stringifyJson(events)).not.toContain("previous@example.com"),
    );
    yield* perform(() =>
      expect(localStorage.getItem(persistenceKey)).toBeNull(),
    );
    yield* perform(() => expect(document.cookie).not.toContain(persistenceKey));
    consent.resetIdentity();
    yield* perform(() => expect(consent.getStatus()).toBe("denied"));
    yield* perform(() =>
      expect(client.get_distinct_id()).toBe("$posthog_cookieless"),
    );

    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Cookie preferences" }),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Accept" })),
    );
    events = [];
    client.identify("next-user");
    client.capture("after_accepting_again");
    yield* perform(() => expect(consent.getStatus()).toBe("granted"));
    yield* perform(() =>
      expect(events.at(-1)?.properties["distinct_id"]).toBe("next-user"),
    );
    yield* perform(() =>
      expect(stringifyJson(events)).not.toContain("previous-user"),
    );
    yield* perform(() =>
      expect(localStorage.getItem(persistenceKey)).not.toBeNull(),
    );
  }),
};
