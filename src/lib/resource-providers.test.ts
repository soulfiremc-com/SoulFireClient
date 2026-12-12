import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACCOUNT_PROVIDERS,
  PROXY_PROVIDERS,
} from "@/lib/resource-providers.ts";

import { Record as Rec } from "effect";

test("keeps exact affiliate identifiers", () => {
  const urls = Rec.fromEntries(
    [...PROXY_PROVIDERS, ...ACCOUNT_PROVIDERS].map((entry) => [
      entry.id,
      entry.url,
    ]),
  );
  assert.ok(urls["webshare"]?.includes("referral_code=36gneippfiwt"));
  assert.ok(urls["proxy-seller"]?.includes("partner=GRJY71PA3XWPPP"));
  assert.ok(urls["proxyscrape"]?.includes("ref=mge4mtc"));
  assert.ok(urls["iproyal"]?.includes("r=soulfire"));
  assert.ok(urls["decodo"]?.includes("/K0rr7e"));
  assert.ok(urls["oxylabs"]?.includes("aff_id=1896"));
  assert.equal(urls["localts"], "https://localts.store/?campaign=soulfire");
  assert.equal(urls["alts-fast"], "https://altsmc.com/?referral=SOULFIRE");
  assert.equal(urls["ravealts"], "https://ravealts.com?via=soulfire");
  assert.equal(urls["loopway"], "https://app.loopway.io/sign-up?ref=soulfire");
  assert.equal(
    urls["serpproxies"],
    "https://app.serpproxies.com/sign-up?ref=soulfire",
  );
  assert.equal(urls["kynoselling"], "https://kynoselling.xyz/?ref=SOULFIRE");
  assert.ok(urls["g2g"]?.includes("/r/f9dcd2c282ff4d989cc083c4bed2424a"));
  assert.equal(urls["shibamc"], "https://shibamc.club/r/SOULFIRE");
});

test("only documented integrations advertise in-app purchases", () => {
  const buyers = [...PROXY_PROVIDERS, ...ACCOUNT_PROVIDERS]
    .filter((entry) => entry.capabilities.includes("buy"))
    .map((entry) => entry.id);
  assert.deepEqual(buyers, [
    "proxy-seller",
    "ravealts",
    "fernan",
    "localts",
    "alts-fast",
    "nicealts",
  ]);
});

test("checkout-only providers have no connection or requirements", () => {
  for (const entry of [...PROXY_PROVIDERS, ...ACCOUNT_PROVIDERS]) {
    if (!entry.capabilities.includes("checkout")) continue;
    assert.deepEqual(entry.capabilities, ["checkout"]);
    assert.equal(entry.connection, undefined);
    assert.deepEqual(entry.needs, []);
  }
});
