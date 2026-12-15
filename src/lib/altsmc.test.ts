import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { stringifyJson } from "@/lib/json";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import {
  ALTSMC_REFERRAL_CODE,
  AltsmcApiError,
  altsmcLink,
  altsmcQuoteLifetime,
  altsmcUnitPrice,
  createAltsmcQuote,
  fetchAltsmcAccount,
  fetchAltsmcDelivery,
  fetchAltsmcOrder,
  findAltsmcOrder,
  formatAltsmcDelivery,
  isAltsmcAttemptRetryable,
  isAltsmcOrderUncertain,
  newAltsmcPurchaseAttempt,
  parseRetryAfter,
  placeAltsmcOrder,
  type AltsmcProduct,
  type AltsmcQuote,
} from "./altsmc.ts";
import {
  ProviderApiError,
  withProviderFetch,
  type ProviderFetch,
} from "./provider-request.ts";
import {
  validateProviderRequest,
  type ProviderRequest,
  type ProviderResponse,
} from "./provider-request-policy.ts";

const parseJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

/** Draws only zero bytes, so every UUID it makes is known. */
const zeroRandom = Layer.succeed(
  SecureRandom.SecureRandom,
  SecureRandom.make((size) => new Uint8Array(size)),
);

const product: AltsmcProduct = {
  product_id: "regular-unbanned",
  name: "Regular Unbanned Account",
  available_quantity: 40,
  purchasable: true,
  min_quantity: 1,
  max_quantity: 100,
  cooldown_until: null,
  price: {
    unit_amount_minor: 650,
    currency: "USD",
    scale: 2,
    bulk_tiers: [
      { min_quantity: 10, discount_percent: 10, unit_amount_minor: 600 },
      { min_quantity: 25, discount_percent: 15, unit_amount_minor: 550 },
    ],
  },
  warranty: { normal_days: 7 },
};
const quote: AltsmcQuote = {
  quote_id: "qt_1",
  expires_at: "2026-12-02T22:25:30.862Z",
  product_id: "regular-unbanned",
  quantity: 10,
  currency: "USD",
  scale: 2,
  unit_amount_minor: 650,
  subtotal_minor: 6500,
  discounts: [{ type: "volume", amount_minor: 500 }],
  total_minor: 6000,
  balance_after_minor: 4000,
};
const order = {
  order_id: "EVsgxTdmxsVd",
  client_reference: "soulfire-ref",
  status: "completed",
  product_id: "regular-unbanned",
  requested_quantity: 10,
  delivered_quantity: 10,
  refunded_quantity: 0,
  currency: "USD",
  scale: 2,
  charged_minor: 6000,
  refunded_minor: 0,
  created_at: "2026-12-02T22:24:35.000Z",
  warranty_expires_at: "2026-12-09T22:24:49.000Z",
  order_url: "https://altsmc.com/order?id=EVsgxTdmxsVd",
};
const item = {
  item_id: "A268lMkg9xP2",
  username: "Szymsterv",
  format: "full_access_bundle",
  login: { email: "user@outlook.com", password: null },
  recovery: { code: "AAAAA-BBBBB", email: "user@msaccountsafety.com" },
  two_factor: {
    required: true,
    method: "security_email",
    totp_url: "https://mctotps.com/",
  },
  import: {
    formats: [],
    requires_user_action: true,
    next_step: "secure_then_sign_in",
  },
  securing_url: "https://altsmc.com/secure",
};

function json(data: unknown, status = 200, retryAfter?: string) {
  const response: ProviderResponse = { status, body: stringifyJson(data) };
  if (retryAfter !== undefined) response.retryAfter = retryAfter;
  return response;
}

function errorResponse(code: string, status: number, retryAfter?: string) {
  return json(
    {
      error: { code, message: code, request_id: "req_1", retryable: false },
    },
    status,
    retryAfter,
  );
}

function mock(
  handler: (request: ProviderRequest, url: URL) => ProviderResponse,
) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = (request) =>
    runTestPromise(
      Effect.sync(() => {
        assert.ok(Result.isSuccess(validateProviderRequest(request)));
        requests.push(request);
        return handler(request, new URL(request.url));
      }),
    );
  return { requests, fetcher };
}

effectTest(
  "connecting loads the balance, products and recent orders with the key",
  () =>
    Effect.gen(function* () {
      const { requests, fetcher } = mock((_request, url) => {
        if (url.pathname === "/v1/me")
          return json({
            data: {
              customer_id: "c1",
              display_name: "player",
              balance: { amount_minor: 10_000, currency: "USD", scale: 2 },
            },
          });
        if (url.pathname === "/v1/products")
          return json({ data: { products: [product] } });
        return json({ data: { orders: [order], next_cursor: null } });
      });
      const account = yield* withProviderFetch(
        fetchAltsmcAccount(" amc_live_key "),
        fetcher,
      );
      assert.equal(account.me.balance.amount_minor, 10_000);
      assert.equal(account.products.at(0)?.product_id, "regular-unbanned");
      assert.equal(account.orders.at(0)?.order_id, "EVsgxTdmxsVd");
      assert.equal(requests.length, 3);
      for (const request of requests)
        assert.equal(request.headers?.["X-API-Key"], "amc_live_key");
    }),
);

effectTest("an empty key never reaches AltsMC", () =>
  Effect.gen(function* () {
    const { requests, fetcher } = mock(() => json({}));
    const error = yield* Effect.flip(
      withProviderFetch(fetchAltsmcAccount("  "), fetcher),
    );
    assert.ok(
      Schema.is(ProviderApiError)(error) && error.reason === "authentication",
    );
    assert.equal(requests.length, 0);
  }),
);

test("bulk tiers set the indicative unit price", () => {
  assert.equal(altsmcUnitPrice(product, 1), 650);
  assert.equal(altsmcUnitPrice(product, 10), 600);
  assert.equal(altsmcUnitPrice(product, 30), 550);
});

effectTest("quotes send the SoulFire referral code", () =>
  Effect.gen(function* () {
    const { requests, fetcher } = mock(() => json({ data: quote }, 201));
    const result = yield* withProviderFetch(
      createAltsmcQuote("key", product, 10),
      fetcher,
    );
    assert.equal(result.total_minor, 6000);
    const body = yield* parseJson(requests.at(0)?.body ?? "");
    assert.deepEqual(body, {
      product_id: "regular-unbanned",
      quantity: 10,
      referral_code: ALTSMC_REFERRAL_CODE,
      coupon_code: null,
    });
    assert.equal(requests.at(0)?.method, "POST");
  }),
);

effectTest(
  "quotes reject quantities outside the product limits without a request",
  () =>
    Effect.gen(function* () {
      const { requests, fetcher } = mock(() => json({ data: quote }, 201));
      for (const quantity of [0, 41, 1.5])
        yield* Effect.flip(
          withProviderFetch(
            createAltsmcQuote("key", product, quantity),
            fetcher,
          ),
        );
      assert.equal(requests.length, 0);
    }),
);

effectTest("a quote for a different product or quantity is rejected", () =>
  Effect.gen(function* () {
    const { fetcher } = mock(() =>
      json({ data: { ...quote, quantity: 11 } }, 201),
    );
    yield* Effect.flip(
      withProviderFetch(createAltsmcQuote("key", product, 10), fetcher),
    );
  }),
);

effectTest(
  "orders send the quoted total, client reference and idempotency key",
  () =>
    Effect.gen(function* () {
      const attempt = yield* newAltsmcPurchaseAttempt(quote);
      assert.deepEqual(attempt, {
        quoteId: "qt_1",
        expectedTotalMinor: 6000,
        clientReference: "soulfire-00000000-0000-4000-8000-000000000000",
        idempotencyKey: "00000000-0000-4000-8000-000000000000",
      });
      const { requests, fetcher } = mock(() =>
        json(
          {
            data: {
              order_id: "EVsgxTdmxsVd",
              status: "processing",
              client_reference: "soulfire-00000000-0000-4000-8000-000000000000",
              retry_after_seconds: 2,
            },
          },
          202,
        ),
      );
      const placed = yield* withProviderFetch(
        placeAltsmcOrder("key", attempt),
        fetcher,
      );
      assert.equal(placed.order_id, "EVsgxTdmxsVd");
      assert.equal(
        requests.at(0)?.headers?.["Idempotency-Key"],
        "00000000-0000-4000-8000-000000000000",
      );
      const body = yield* parseJson(requests.at(0)?.body ?? "");
      assert.deepEqual(body, {
        quote_id: "qt_1",
        expected_total_minor: 6000,
        client_reference: "soulfire-00000000-0000-4000-8000-000000000000",
      });
    }),
  { layer: zeroRandom },
);

effectTest(
  "a retried attempt repeats the exact same request",
  () =>
    Effect.gen(function* () {
      const attempt = yield* newAltsmcPurchaseAttempt(quote);
      assert.notEqual(
        attempt.clientReference,
        `soulfire-${attempt.idempotencyKey}`,
      );
      let calls = 0;
      const { requests, fetcher } = mock(() => {
        calls++;
        return calls === 1
          ? errorResponse("INTERNAL_ERROR", 500)
          : json(
              {
                data: {
                  order_id: "EVsgxTdmxsVd",
                  status: "processing",
                  client_reference: attempt.clientReference,
                },
              },
              202,
            );
      });
      const first = yield* Effect.flip(
        withProviderFetch(placeAltsmcOrder("key", attempt), fetcher),
      );
      assert.ok(isAltsmcOrderUncertain(first));
      yield* withProviderFetch(placeAltsmcOrder("key", attempt), fetcher);
      assert.deepEqual(requests[0], requests[1]);
    }),
  { layer: SecureRandom.layerWebCrypto },
);

effectTest(
  "documented order errors keep their code and Retry-After",
  () =>
    Effect.gen(function* () {
      const attempt = yield* newAltsmcPurchaseAttempt(quote);
      for (const [code, status] of [
        ["QUOTE_EXPIRED", 409],
        ["PRICE_CHANGED", 409],
        ["INSUFFICIENT_BALANCE", 409],
        ["OUT_OF_STOCK", 409],
      ] as const) {
        const { fetcher } = mock(() => errorResponse(code, status));
        const error = yield* Effect.flip(
          withProviderFetch(placeAltsmcOrder("key", attempt), fetcher),
        );
        assert.ok(Schema.is(AltsmcApiError)(error));
        assert.equal(error.code, code);
        assert.equal(error.requestId, "req_1");
        assert.equal(isAltsmcOrderUncertain(error), false);
        assert.equal(isAltsmcAttemptRetryable(error), false);
      }
      const { fetcher } = mock(() => errorResponse("RATE_LIMITED", 429, "12"));
      const limited = yield* Effect.flip(
        withProviderFetch(placeAltsmcOrder("key", attempt), fetcher),
      );
      assert.ok(Schema.is(AltsmcApiError)(limited));
      assert.equal(limited.retryAfterSeconds, 12);
      assert.equal(isAltsmcOrderUncertain(limited), false);
      assert.equal(isAltsmcAttemptRetryable(limited), true);
    }),
  { layer: SecureRandom.layerWebCrypto },
);

test("server failures and broken responses leave an order uncertain", () => {
  assert.ok(isAltsmcOrderUncertain(ProviderApiError.new("network")));
  assert.ok(isAltsmcOrderUncertain(ProviderApiError.new("response")));
  assert.ok(isAltsmcOrderUncertain(new Error("boom")));
  assert.ok(
    isAltsmcOrderUncertain(
      AltsmcApiError.make({
        code: "IDEMPOTENCY_CONFLICT",
        status: 409,
        requestId: null,
        retryAfterSeconds: null,
        message: "conflict",
      }),
    ),
  );
  assert.equal(
    isAltsmcOrderUncertain(ProviderApiError.new("authentication")),
    false,
  );
});

effectTest("non-envelope errors map to provider reasons", () =>
  Effect.gen(function* () {
    const { fetcher } = mock(() => ({ status: 401, body: "nope" }));
    const error = yield* Effect.flip(
      withProviderFetch(fetchAltsmcOrder("key", "EVsgxTdmxsVd"), fetcher),
    );
    assert.ok(
      Schema.is(ProviderApiError)(error) && error.reason === "authentication",
    );
  }),
);

effectTest("orders are recovered by client reference", () =>
  Effect.gen(function* () {
    const { requests, fetcher } = mock((_request, url) =>
      json({
        data: {
          orders:
            url.searchParams.get("client_reference") === "soulfire-ref"
              ? [order]
              : [],
          next_cursor: null,
        },
      }),
    );
    assert.equal(
      (yield* withProviderFetch(
        findAltsmcOrder("key", "soulfire-ref"),
        fetcher,
      ))?.order_id,
      "EVsgxTdmxsVd",
    );
    const missing = yield* withProviderFetch(
      findAltsmcOrder("key", "soulfire-missing"),
      fetcher,
    );
    assert.equal(missing, null);
    assert.equal(requests.length, 2);
  }),
);

effectTest("order IDs cannot change the request path", () =>
  Effect.gen(function* () {
    const { requests, fetcher } = mock(() => json({ data: order }));
    for (const id of ["../me", "a/b", "a?b", ""])
      yield* Effect.flip(
        withProviderFetch(fetchAltsmcOrder("key", id), fetcher),
      );
    assert.equal(requests.length, 0);
  }),
);

effectTest("delivery reads every page", () =>
  Effect.gen(function* () {
    const { requests, fetcher } = mock((_request, url) =>
      json({
        data: {
          order_id: "EVsgxTdmxsVd",
          schema_version: 1,
          status: "ready",
          items: [
            {
              ...item,
              item_id: url.searchParams.get("cursor") ? "second" : "first",
            },
          ],
          next_cursor: url.searchParams.get("cursor") ? null : "page-2",
        },
      }),
    );
    const items = yield* withProviderFetch(
      fetchAltsmcDelivery("key", "EVsgxTdmxsVd"),
      fetcher,
    );
    assert.deepEqual(
      items?.map((entry) => entry.item_id),
      ["first", "second"],
    );
    assert.equal(requests.length, 2);
    assert.equal(
      new URL(requests.at(1)?.url ?? "").searchParams.get("cursor"),
      "page-2",
    );
  }),
);

effectTest("delivered bundles copy as readable text", () =>
  Effect.gen(function* () {
    const { fetcher } = mock(() =>
      json({
        data: {
          order_id: "EVsgxTdmxsVd",
          status: "ready",
          items: [item],
          next_cursor: null,
        },
      }),
    );
    const items = yield* withProviderFetch(
      fetchAltsmcDelivery("key", "EVsgxTdmxsVd"),
      fetcher,
    );
    assert.equal(
      formatAltsmcDelivery(items ?? []),
      [
        "Username: Szymsterv",
        "Email: user@outlook.com",
        "Recovery code: AAAAA-BBBBB",
        "Recovery email: user@msaccountsafety.com",
      ].join("\n"),
    );
  }),
);

effectTest("a delivery that is not ready returns nothing to import", () =>
  Effect.gen(function* () {
    const { fetcher } = mock(() =>
      json({
        data: {
          order_id: "EVsgxTdmxsVd",
          status: "preparing",
          items: [item],
          next_cursor: null,
        },
      }),
    );
    const delivery = yield* withProviderFetch(
      fetchAltsmcDelivery("key", "EVsgxTdmxsVd"),
      fetcher,
    );
    assert.equal(delivery, null);
  }),
);

effectTest("quote lifetimes follow the server clock", () =>
  Effect.gen(function* () {
    // The server says the quote holds 45 more seconds, whatever the local
    // clock says.
    assert.equal(
      altsmcQuoteLifetime(
        "2026-12-02T22:25:30.000Z",
        "Wed, 02 Dec 2026 22:24:45 GMT",
      ),
      45_000,
    );
    assert.equal(
      altsmcQuoteLifetime(
        "2026-12-02T22:25:30.000Z",
        "Wed, 02 Dec 2026 22:26:00 GMT",
      ),
      0,
    );
    // Without a usable Date header, the documented 60 seconds apply.
    assert.equal(
      altsmcQuoteLifetime("2026-12-02T22:25:30.000Z", undefined),
      60_000,
    );
    assert.equal(
      altsmcQuoteLifetime("soon", "Wed, 02 Dec 2026 22:24:45 GMT"),
      60_000,
    );

    const { fetcher } = mock(() => ({
      ...json({ data: quote }, 201),
      date: "Wed, 02 Dec 2026 22:25:00 GMT",
    }));
    const received = yield* withProviderFetch(
      createAltsmcQuote("key", product, 10),
      fetcher,
    );
    assert.equal(received.holdsForMs, 30_862);
  }),
);

test("Retry-After accepts seconds and HTTP dates", () => {
  assert.equal(parseRetryAfter(undefined, 0), null);
  assert.equal(parseRetryAfter("7", 0), 7);
  assert.equal(
    parseRetryAfter("Wed, 09 Dec 2026 12:00:30 GMT", Date.UTC(2026, 11, 9, 12)),
    30,
  );
  assert.equal(parseRetryAfter("soon", 0), null);
});

test("only documented https links are opened", () => {
  assert.equal(
    altsmcLink("https://altsmc.com/order?id=1"),
    "https://altsmc.com/order?id=1",
  );
  assert.equal(altsmcLink("https://mctotps.com/"), "https://mctotps.com/");
  assert.equal(altsmcLink("http://altsmc.com/"), null);
  assert.equal(altsmcLink("https://altsmc.com.evil.test/"), null);
  assert.equal(altsmcLink("data:text/plain,altsmc.com"), null);
  assert.equal(altsmcLink(null), null);
});
