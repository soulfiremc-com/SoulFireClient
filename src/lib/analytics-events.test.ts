import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeOutboundLink,
  markFirstBotStart,
  outboundLinkProperties,
  proxyBatchType,
} from "./analytics-events";
import {
  ACCOUNT_PROVIDERS,
  PROXY_PROVIDERS,
  providerLinkTracking,
} from "./resource-providers";

const category = (href: string) => describeOutboundLink(href)?.category;

test("soulfiremc.com links get the category of the page they open", () => {
  assert.equal(
    category("https://soulfiremc.com/get-accounts?utm_source=soulfire-client"),
    "account",
  );
  assert.equal(
    category("https://soulfiremc.com/get-proxies?utm_source=soulfire-client"),
    "proxy",
  );
  assert.equal(category("https://soulfiremc.com/docs/usage/proxies"), "docs");
  assert.equal(category("https://ts.soulfiremc.com/"), "docs");
  assert.equal(category("https://soulfiremc.com/discord?x=1"), "social");
  assert.equal(category("https://soulfiremc.com/pricing"), "other");
  assert.equal(category("https://discord.gg/abc"), "social");
  assert.equal(category("https://example.com/docs"), "other");
});

test("only http links count as outbound", () => {
  assert.equal(describeOutboundLink("mailto:someone@example.com"), null);
  assert.equal(describeOutboundLink("not a url"), null);
});

test("outbound link properties keep only the host, never the path or query", () => {
  const properties = outboundLinkProperties(
    "https://www.webshare.io/secret/path?referral_code=abc&token=xyz",
    undefined,
  );
  assert.deepEqual(properties, {
    partner_id: null,
    link_domain: "webshare.io",
    category: "other",
    placement: "unspecified",
    position: null,
    in_stock: null,
    is_affiliate: false,
  });
});

test("placement falls back to the link's utm_campaign", () => {
  assert.equal(
    outboundLinkProperties(
      "https://soulfiremc.com/pricing?utm_campaign=support-dialog",
      undefined,
    )?.placement,
    "support-dialog",
  );
  assert.equal(
    outboundLinkProperties(
      "https://soulfiremc.com/pricing?utm_campaign=support-dialog",
      { placement: "titlebar" },
    )?.placement,
    "titlebar",
  );
});

test("provider links report the partner, its category, and affiliate status", () => {
  const [proxyProvider] = PROXY_PROVIDERS;
  const [accountProvider] = ACCOUNT_PROVIDERS;
  assert.deepEqual(
    outboundLinkProperties(
      proxyProvider.url,
      providerLinkTracking(proxyProvider, "provider_gallery", 2),
    ),
    {
      partner_id: proxyProvider.id,
      link_domain: new URL(proxyProvider.url).hostname.replace(/^www\./u, ""),
      category: "proxy",
      placement: "provider_gallery",
      position: 2,
      in_stock: null,
      is_affiliate: proxyProvider.affiliate,
    },
  );
  assert.equal(
    providerLinkTracking(accountProvider, "provider_flow").category,
    "account",
  );
});

test("first bot start is reported once per project on a device", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  assert.equal(markFirstBotStart(storage, "a"), true);
  assert.equal(markFirstBotStart(storage, "a"), false);
  assert.equal(markFirstBotStart(storage, "b"), true);
  assert.equal(markFirstBotStart(undefined, "c"), false);
});

test("a damaged first start record starts over instead of failing", () => {
  const storage = {
    getItem: () => "{not json",
    setItem: () => {},
  };
  assert.equal(markFirstBotStart(storage, "a"), true);
  const blocked = {
    getItem: () => {
      // oxlint-disable-next-line effect-native/no-throw -- Simulate a synchronous browser storage exception in the fallback test.
      throw new DOMException("blocked", "SecurityError");
    },
    setItem: () => {},
  };
  assert.equal(markFirstBotStart(blocked, "a"), false);
});

test("proxy batches report one type or mixed", () => {
  assert.equal(proxyBatchType(["HTTP", "HTTP"]), "http");
  assert.equal(proxyBatchType(["HTTP", "SOCKS5"]), "mixed");
  assert.equal(proxyBatchType([]), "mixed");
});
