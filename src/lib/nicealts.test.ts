import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Record as Rec, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { strToU8, zipSync } from "fflate";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import {
  downloadNicealtsCookies,
  fetchNicealtsAccount,
  guessNicealtsFormat,
  NicealtsApiError,
  nicealtsAccounts,
  purchaseNicealtsAccount,
} from "./nicealts.ts";
import {
  ProviderApiError,
  providerFetchLayer,
  type ProviderFetch,
  type ProviderHttp,
} from "./provider-request.ts";
import {
  validateProviderRequest,
  type ProviderRequest,
  type ProviderResponse,
} from "./provider-request-policy.ts";

const runProvider = <A, E>(
  effect: Effect.Effect<A, E, ProviderHttp>,
  fetcher: ProviderFetch,
  signal?: AbortSignal,
) =>
  Effect.runPromise(Effect.provide(effect, providerFetchLayer(fetcher)), {
    signal,
  });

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
  const account = await runProvider(fetchNicealtsAccount(" key "), fetcher);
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
    runProvider(fetchNicealtsAccount("  "), fetcher),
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
  const result = await runProvider(
    purchaseNicealtsAccount("key", "1", 10),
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
      runProvider(purchaseNicealtsAccount("key", product, price), fetcher),
      (error: unknown) =>
        Schema.is(ProviderApiError)(error) && error.reason === reason,
    );
    assert.equal(
      requests.some((request) => request.url.endsWith("/api/purchase")),
      false,
    );
  }
});

test("cookie products are bought, undocumented ones never are", async () => {
  const cookie = mock({ purchase: json({ items: [], order_id: "#Ck1" }) });
  assert.deepEqual(
    await runProvider(purchaseNicealtsAccount("key", "4", 5), cookie.fetcher),
    { orderId: "#Ck1", items: [] },
  );
  assert.equal(
    cookie.requests.at(-1)?.url,
    "https://app.nicealts.com/api/purchase",
  );
  for (const product of ["67", "7"]) {
    const { requests, fetcher } = mock();
    await assert.rejects(
      runProvider(purchaseNicealtsAccount("key", product, 5), fetcher),
    );
    assert.equal(requests.length, 0);
  }
});

test("documented purchase errors keep their status", async () => {
  for (const status of [402, 403, 404, 429]) {
    const { fetcher } = mock({
      purchase: { status, body: '{"error":"x"}', retryAfter: "30" },
    });
    const error = await runProvider(
      purchaseNicealtsAccount("key", "1", 10),
      fetcher,
    ).catch((error_: unknown) => error_);
    assert.ok(Schema.is(NicealtsApiError)(error));
    assert.equal(error.status, status);
    assert.equal(error.retryAfterSeconds, 30);
  }
  const { fetcher } = mock({ purchase: { status: 502, body: "" } });
  await assert.rejects(
    runProvider(purchaseNicealtsAccount("key", "1", 10), fetcher),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) && error.reason === "response",
  );
});

test("an empty delivery is reported, not imported", async () => {
  const { fetcher } = mock({ purchase: json({ items: [], order_id: "#1" }) });
  await assert.rejects(
    runProvider(purchaseNicealtsAccount("key", "1", 10), fetcher),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) &&
      error.reason === "response" &&
      error.sent === true,
  );
});

test("only a failed purchase request may have bought something", async () => {
  const { fetcher: base } = mock();
  let purchases = 0;
  const failing =
    (path: string): ProviderFetch =>
    async (request, signal) => {
      if (new URL(request.url).pathname === "/api/purchase") purchases++;
      if (new URL(request.url).pathname === path)
        throw new Error("connection lost");
      return base(request, signal);
    };
  // A failed check runs before the purchase request, so nothing was sent.
  await assert.rejects(
    runProvider(
      purchaseNicealtsAccount("key", "1", 10),
      failing("/api/balance"),
    ),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) &&
      error.reason === "network" &&
      error.sent === undefined,
  );
  assert.equal(purchases, 0);
  await assert.rejects(
    runProvider(
      purchaseNicealtsAccount("key", "1", 10),
      failing("/api/purchase"),
    ),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) &&
      error.reason === "network" &&
      error.sent === true,
  );
  assert.equal(purchases, 1);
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
  validateProviderRequest({
    url: "https://app.nicealts.com/api/download-file?api_key=k&order_id=%231",
    method: "GET",
    responseType: "base64",
  });
  for (const [path, method] of [
    ["/api/download-file", "POST"],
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

function cookieJar(user: string) {
  return [
    "# Netscape HTTP Cookie File",
    "",
    `.login.live.com\tTRUE\t/\tTRUE\t0\t__Host-MSAAUTHP\t${user}`,
    `.live.com\tTRUE\t/\tTRUE\t0\tMSPAuth\t${user}-auth`,
  ].join("\n");
}

function zip(files: Record<string, string>): Uint8Array {
  return zipSync(Rec.map(files, (content) => strToU8(content)));
}

function download(response: ProviderResponse | Uint8Array) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = async (request) => {
    validateProviderRequest(request);
    requests.push(request);
    return response instanceof Uint8Array
      ? { status: 200, body: Base64.encode(response) }
      : response;
  };
  return { requests, fetcher };
}

test("cookie orders download as a zip and import one payload per account", async () => {
  const archive = zip({
    "cookies/first.txt": cookieJar("first"),
    "cookies/more.txt": `${cookieJar("second")}\n\n${cookieJar("third")}`,
    "__MACOSX/cookies/._first.txt": "metadata",
    "cookies/empty.txt": "",
  });
  const { requests, fetcher } = download(archive);
  const cookies = await runProvider(
    downloadNicealtsCookies(" key ", "#Ce9j"),
    fetcher,
  );
  assert.equal(cookies.length, 3);
  assert.ok(cookies.every((cookie) => cookie.includes("__Host-MSAAUTHP")));
  assert.ok(cookies[2]?.includes("third-auth"));
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request?.method, "GET");
  assert.equal(request.responseType, "base64");
  assert.equal(
    request.url,
    "https://app.nicealts.com/api/download-file?api_key=key&order_id=%23Ce9j",
  );
});

test("unreadable, oversized and empty archives are not imported", async () => {
  const many: Record<string, string> = {};
  for (let index = 0; index < 501; index += 1)
    many[`${index}.txt`] = cookieJar(String(index));
  const cases: [Uint8Array, string][] = [
    [strToU8('{"error":"not a zip"}'), "response"],
    [zip({ "big.txt": "0".repeat(1_100_000) }), "response"],
    [zip(many), "response"],
    [zip({ "readme.txt": "  " }), "empty"],
  ];
  for (const [archive, reason] of cases) {
    const { fetcher } = download(archive);
    await assert.rejects(
      runProvider(downloadNicealtsCookies("key", "#1"), fetcher),
      (error: unknown) =>
        Schema.is(ProviderApiError)(error) && error.reason === reason,
    );
  }
});

test("cookie download errors keep their meaning", async () => {
  const unauthorized = download({ status: 401, body: "" });
  await assert.rejects(
    runProvider(downloadNicealtsCookies("key", "#1"), unauthorized.fetcher),
    (error: unknown) =>
      Schema.is(ProviderApiError)(error) && error.reason === "authentication",
  );
  const missing = download({ status: 404, body: "" });
  const error = await runProvider(
    downloadNicealtsCookies("key", "#1"),
    missing.fetcher,
  ).catch((error_: unknown) => error_);
  assert.ok(Schema.is(NicealtsApiError)(error));
  assert.equal(error.status, 404);
  const empty = download({ status: 200, body: "" });
  await assert.rejects(
    runProvider(downloadNicealtsCookies("", "#1"), empty.fetcher),
  );
  assert.equal(empty.requests.length, 0);
});

test("cookie deliveries import as cookies", () => {
  assert.equal(
    nicealtsAccounts([cookieJar("a")], "cookies").credentialType,
    AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
  );
});
