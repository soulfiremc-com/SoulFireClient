import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import {
  fetchNicealtsAccount,
  guessNicealtsFormat,
  NicealtsApiError,
  nicealtsAccounts,
  purchaseNicealtsAccount,
} from "./nicealts.ts";
import { ProviderApiError, type ProviderFetch } from "./provider-request.ts";
import {
  validateProviderRequest,
  type ProviderRequest,
  type ProviderResponse,
} from "./provider-request-policy.ts";

const token = "eyJraWQiOiJhIn0.eyJzdWIiOiJiIn0.c2ln";
// The live endpoint also returns undocumented IDs, which SoulFire ignores.
const stock = {
  status: "success",
  stock: { "0": 0, "1": 9, "4": 3, "5": 0, "6": 2, "67": 4, "68": 1 },
  prices: { "0": 0, "1": 10, "4": 5, "5": 5, "6": 2, "67": 10, C: 5 },
};

function json(data: unknown, status = 200): ProviderResponse {
  return { status, body: JSON.stringify(data) };
}

function mock(
  overrides: {
    price?: number;
    balance?: number;
    purchase?: ProviderResponse;
  } = {},
) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = async (request) => {
    validateProviderRequest(request);
    requests.push(request);
    const path = new URL(request.url).pathname;
    if (path === "/public/stock")
      return json({
        ...stock,
        prices: { ...stock.prices, "1": overrides.price ?? 10 },
      });
    if (path === "/api/balance")
      return json({ balance: overrides.balance ?? 500, username: "player" });
    if (path === "/api/history")
      return json({
        status: "success",
        history: [
          {
            purchase_id: "#aB3dE",
            product_id: "1",
            timestamp: "2026-09-12 13:40:12",
            items: [token],
            mc_usernames: ["Steve"],
            refund_status: "",
          },
          {
            purchase_id: "#zZ9",
            product_id: 6,
            timestamp: "2026-09-11 10:00:00",
            items: ["refunded"],
            refund_status: "refunded",
          },
        ],
      });
    return overrides.purchase ?? json({ items: [token], order_id: "#Ce9j" });
  };
  return { requests, fetcher };
}

function body(request: ProviderRequest | undefined): unknown {
  return JSON.parse(request?.body ?? "null");
}

test("connecting loads balance, documented offers and recent purchases", async () => {
  const { requests, fetcher } = mock();
  const account = await fetchNicealtsAccount(" key ", undefined, fetcher);
  assert.equal(account.balance, 500);
  assert.equal(account.username, "player");
  assert.deepEqual(
    account.offers.map((offer) => [offer.product.id, offer.stock, offer.price]),
    [
      ["1", 9, 10],
      ["5", 0, 5],
      ["4", 3, 5],
      ["6", 2, 2],
    ],
  );
  assert.deepEqual(
    account.history.map((entry) => [entry.id, entry.productId, entry.refunded]),
    [
      ["#aB3dE", "1", false],
      ["#zZ9", "6", true],
    ],
  );
  const keyed = requests.filter((request) => request.method === "POST");
  assert.equal(keyed.length, 2);
  for (const request of keyed) {
    // The key travels only in the JSON body.
    assert.deepEqual(body(request), { api_key: "key" });
    assert.equal(new URL(request.url).search, "");
  }
});

test("an empty key never reaches Nicealts", async () => {
  const { requests, fetcher } = mock();
  await assert.rejects(
    fetchNicealtsAccount("  ", undefined, fetcher),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) && error.reason === "authentication",
  );
  assert.equal(
    requests.filter((request) => request.method === "POST").length,
    0,
  );
});

test("a purchase checks price, stock and balance, then buys once", async () => {
  const { requests, fetcher } = mock();
  const result = await purchaseNicealtsAccount(
    "key",
    "1",
    10,
    undefined,
    fetcher,
  );
  assert.deepEqual(result, { orderId: "#Ce9j", items: [token] });
  const purchases = requests.filter((request) =>
    request.url.endsWith("/api/purchase"),
  );
  assert.equal(purchases.length, 1);
  assert.deepEqual(body(purchases[0]), { api_key: "key", product_id: "1" });
});

test("a changed price, low balance or empty stock stops the purchase", async () => {
  for (const [overrides, product, price, reason] of [
    [{ price: 12 }, "1", 10, "priceChanged"],
    [{ balance: 5 }, "1", 10, "priceChanged"],
    [{}, "5", 5, "empty"],
  ] as const) {
    const { requests, fetcher } = mock(overrides);
    await assert.rejects(
      purchaseNicealtsAccount("key", product, price, undefined, fetcher),
      (error: unknown) =>
        Schema.is(ProviderApiError)(error) && error.reason === reason,
    );
    assert.equal(
      requests.some((request) => request.url.endsWith("/api/purchase")),
      false,
    );
  }
});

test("cookie and undocumented products are never bought", async () => {
  for (const product of ["4", "67", "7"]) {
    const { requests, fetcher } = mock();
    await assert.rejects(
      purchaseNicealtsAccount("key", product, 5, undefined, fetcher),
    );
    assert.equal(requests.length, 0);
  }
});

test("documented purchase errors keep their status", async () => {
  for (const status of [402, 403, 404, 429]) {
    const { fetcher } = mock({
      purchase: { status, body: '{"error":"x"}', retryAfter: "30" },
    });
    const error = await purchaseNicealtsAccount(
      "key",
      "1",
      10,
      undefined,
      fetcher,
    ).catch((error_: unknown) => error_);
    assert.ok(Schema.is(NicealtsApiError)(error));
    assert.equal(error.status, status);
    assert.equal(error.retryAfterSeconds, 30);
  }
  const { fetcher } = mock({ purchase: { status: 502, body: "" } });
  await assert.rejects(
    purchaseNicealtsAccount("key", "1", 10, undefined, fetcher),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) && error.reason === "response",
  );
});

test("an empty delivery is reported, not imported", async () => {
  const { fetcher } = mock({ purchase: json({ items: [], order_id: "#1" }) });
  await assert.rejects(
    purchaseNicealtsAccount("key", "1", 10, undefined, fetcher),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) && error.reason === "response",
  );
});

test("JWT deliveries preselect access tokens", () => {
  assert.equal(guessNicealtsFormat([token, ` ${token} `]), "access-token");
  assert.equal(guessNicealtsFormat(["user@mail.com:password"]), null);
  assert.equal(guessNicealtsFormat([]), null);
  assert.deepEqual(nicealtsAccounts([` ${token}\n`], "access-token"), {
    payload: [token],
    credentialType: AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
  });
  assert.equal(
    nicealtsAccounts(["a:b"], "credentials").credentialType,
    AccountTypeCredentials.MICROSOFT_JAVA_CREDENTIALS,
  );
  assert.throws(() => nicealtsAccounts(["  "], "access-token"));
});

test("Nicealts requests allow only the documented endpoints", () => {
  validateProviderRequest({
    url: "https://app.nicealts.com/public/stock",
    method: "GET",
  });
  for (const path of ["balance", "history", "purchase"])
    validateProviderRequest({
      url: `https://app.nicealts.com/api/${path}`,
      method: "POST",
      body: "{}",
    });
  for (const [path, method] of [
    ["/api/download-file", "GET"],
    ["/api/generate", "POST"],
    ["/api/custompurchase", "POST"],
    ["/api/balance", "GET"],
    ["/public/stock", "POST"],
  ] as const)
    assert.throws(() => {
      validateProviderRequest({
        url: `https://app.nicealts.com${path}`,
        method,
      });
    });
});
