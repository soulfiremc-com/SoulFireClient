import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, Effect, Schema } from "effect";
import { stringifyJson } from "@/lib/json";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import {
  ProviderApiError,
  withProviderFetch,
  type ProviderFetch,
  type ProviderHttp,
  providerJsonEffect,
} from "./provider-request.ts";
import {
  loadProviderProxies,
  newProviderProxies,
  purchaseSellerOrder,
  quoteSellerOrder,
  type ProviderConnection,
  type SellerOrder,
  WebshareDirectModeError,
} from "./proxy-providers.ts";
import {
  validateProviderRequest,
  type ProviderRequest,
} from "./provider-request-policy.ts";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** Runs an effect that must fail with a provider error of the given reason. */
const expectReason = <A, E>(
  effect: Effect.Effect<A, E, ProviderHttp>,
  fetcher: ProviderFetch,
  reason: ProviderApiError["reason"],
) =>
  withProviderFetch(effect, fetcher).pipe(
    Effect.flip,
    Effect.flatMap((error) =>
      Effect.sync(() => {
        assert.ok(Schema.is(ProviderApiError)(error));
        assert.equal(error.reason, reason);
      }),
    ),
  );

const decodeOrderBody = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      coupon: Schema.String,
      paymentId: Schema.String,
      quantity: Schema.Finite,
      sectionCode: Schema.String,
      periodId: Schema.String,
    }),
  ),
);

const values: ProviderConnection = {
  apiKey: "secret-key",
  username: "proxy-user",
  password: "private:password@",
  resourceId: "order-123",
  sign: "account-sign",
  product: "ipv4",
  mode: "direct",
  limit: 100,
  country: "",
  protocol: ProxyProto_Type.SOCKS5,
};

function mock(responses: unknown[]) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = (request) =>
    runTestPromise(
      Effect.sync(() => {
        assert.ok(Result.isSuccess(validateProviderRequest(request)));
        requests.push(request);
        assert.ok(responses.length, "Unexpected provider request");
        const response = responses.shift();
        return {
          status: 200,
          body:
            typeof response === "string" ? response : stringifyJson(response),
        };
      }),
    );
  return { fetcher, requests };
}

const webProxy = {
  proxy_address: "192.0.2.1",
  port: 1080,
  username: "account",
  password: "part:two@three",
  valid: true,
};

effectTest(
  "Webshare imports authenticated pages and preserves complete credentials",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock([
        {
          results: [webProxy, { ...webProxy, valid: false }],
          next: "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page=2",
        },
        {
          results: [webProxy, { ...webProxy, proxy_address: "2001:db8::1" }],
          next: null,
        },
      ]);
      const result = yield* withProviderFetch(
        loadProviderProxies("webshare", values),
        fetcher,
      );
      assert.equal(requests.length, 2);
      assert.equal(requests[1]?.headers?.["Authorization"], "Token secret-key");
      assert.deepEqual(
        result.map((entry) => entry.address),
        ["inet://192.0.2.1:1080", "inet://[2001:db8::1]:1080"],
      );
      assert.equal(result[0]?.password, "part:two@three");
    }),
);

effectTest(
  "Webshare backbone proxies connect to p.webshare.io with each login",
  () =>
    Effect.gen(function* () {
      // Residential plans return no proxy_address, and the port is for IP auth.
      const residential = { ...webProxy, proxy_address: null, port: 9999 };
      for (const [protocol, expectedPort] of [
        [ProxyProto_Type.SOCKS5, 1080],
        [ProxyProto_Type.HTTP, 80],
      ] as const) {
        const { fetcher, requests } = mock([
          {
            results: [
              { ...residential, username: "user-1" },
              { ...webProxy, username: "user-2", valid: false },
            ],
            next: null,
          },
        ]);
        const result = yield* withProviderFetch(
          loadProviderProxies("webshare", {
            ...values,
            mode: "backbone",
            protocol,
          }),
          fetcher,
        );
        assert.match(requests[0]?.url ?? "", /mode=backbone/u);
        assert.deepEqual(
          result.map((entry) => [entry.address, entry.username, entry.type]),
          [
            [`inet://p.webshare.io:${expectedPort}`, "user-1", protocol],
            [`inet://p.webshare.io:${expectedPort}`, "user-2", protocol],
          ],
        );
        assert.equal(result[0]?.password, "part:two@three");
      }
    }),
);

const rejectedList: ProviderFetch = (request) =>
  runTestPromise(
    Effect.sync(() => {
      assert.ok(Result.isSuccess(validateProviderRequest(request)));
      return { status: 400, body: '{"detail":"Invalid mode"}' };
    }),
  );

effectTest("a rejected Webshare direct list suggests backbone mode", () =>
  Effect.gen(function* () {
    const fetcher = rejectedList;
    const error = yield* Effect.flip(
      withProviderFetch(loadProviderProxies("webshare", values), fetcher),
    );
    assert.ok(Schema.is(WebshareDirectModeError)(error));
    // Backbone requests keep the generic rejection.
    yield* expectReason(
      loadProviderProxies("webshare", { ...values, mode: "backbone" }),
      fetcher,
      "rejected",
    );
  }),
);

effectTest(
  "Webshare stops at the selected limit and does not leak its key to pagination URLs",
  () =>
    Effect.gen(function* () {
      const limited = mock([
        {
          results: [webProxy, { ...webProxy, proxy_address: "192.0.2.2" }],
          next: "https://evil.test/",
        },
      ]);
      assert.equal(
        (yield* withProviderFetch(
          loadProviderProxies("webshare", { ...values, limit: 1 }),
          limited.fetcher,
        )).length,
        1,
      );
      assert.equal(limited.requests.length, 1);
      for (const next of [
        "https://evil.test/",
        "https://proxy.webshare.io/api/v2/register/",
        "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page=1&page_size=100",
      ]) {
        const unsafe = mock([{ results: [], next }]);
        yield* expectReason(
          loadProviderProxies("webshare", values),
          unsafe.fetcher,
          "response",
        );
        assert.equal(unsafe.requests.length, 1);
      }
    }),
);

effectTest(
  "Proxy-Seller uses the selected protocol's port and filters purchased orders",
  () =>
    Effect.gen(function* () {
      for (const [protocol, expectedPort] of [
        [ProxyProto_Type.HTTP, 8080],
        [ProxyProto_Type.SOCKS5, 1080],
      ] as const) {
        const { fetcher, requests } = mock([
          {
            status: "success",
            data: {
              items: [
                {
                  ip: "2001:db8::1",
                  port_socks: 1080,
                  port_http: 8080,
                  login: "proxy-user",
                  password: "secret:@",
                },
              ],
            },
          },
        ]);
        const [entry] = yield* withProviderFetch(
          loadProviderProxies("proxy-seller", { ...values, protocol }),
          fetcher,
        );
        assert.ok(entry);
        assert.equal(entry.address, `inet://[2001:db8::1]:${expectedPort}`);
        assert.equal(entry.password, "secret:@");
        const request = requests[0];
        assert.ok(request != null, "No provider request");
        assert.equal(
          new URL(request.url).searchParams.get("orderId"),
          "order-123",
        );
      }
    }),
);

effectTest(
  "ProxyScrape requests credential exports with SOCKS-specific ports",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock([
        "socks5://user:password@192.0.2.1:1080\nsocks5://user:password@192.0.2.2:1080\n",
      ]);
      const result = yield* withProviderFetch(
        loadProviderProxies("proxyscrape", {
          ...values,
          product: "datacenter_shared",
        }),
        fetcher,
      );
      assert.equal(result.length, 2);
      assert.equal(result[0]?.type, ProxyProto_Type.SOCKS5);
      const request = requests[0];
      assert.ok(request != null, "No provider request");
      assert.equal(new URL(request.url).searchParams.get("protocol"), "socks");
      assert.equal(
        new URL(request.url).searchParams.get("format"),
        "credentials",
      );
      assert.equal(requests[0]?.headers?.["api-token"], "secret-key");
    }),
);

effectTest("IPRoyal imports an order using the shared protocol port", () =>
  Effect.gen(function* () {
    const { fetcher } = mock([
      {
        proxy_data: {
          ports: { socks5: 12_324, "http|https": 12_323 },
          proxies: [
            { ip: "192.0.2.1", username: "user", password: "secret" },
            "192.0.2.2:12323:user:secret:@",
          ],
        },
      },
    ]);
    const result = yield* withProviderFetch(
      loadProviderProxies("iproyal", { ...values, resourceId: "420" }),
      fetcher,
    );
    assert.deepEqual(
      result.map((entry) => entry.address),
      ["inet://192.0.2.1:12324", "inet://192.0.2.2:12324"],
    );
    assert.equal(result[1]?.password, "secret:@");
  }),
);

effectTest(
  "Decodo handles its JSON-encoded array response and does not pretend HTTP endpoints are SOCKS5",
  () =>
    Effect.gen(function* () {
      const proxies = yield* encodeJson([
        "http://user-session-1:password@gate.decodo.com:10000",
      ]);
      const response = yield* encodeJson(proxies);
      const { fetcher, requests } = mock([response]);
      const result = yield* withProviderFetch(
        loadProviderProxies("decodo", {
          ...values,
          protocol: ProxyProto_Type.HTTP,
          country: "DE",
        }),
        fetcher,
      );
      assert.equal(result[0]?.type, ProxyProto_Type.HTTP);
      assert.equal(result[0].address, "inet://gate.decodo.com:10000");
      const request = requests[0];
      assert.ok(request != null, "No provider request");
      assert.equal(new URL(request.url).searchParams.get("country"), "de");
      yield* expectReason(
        loadProviderProxies("decodo", values),
        fetcher,
        "response",
      );
    }),
);

effectTest("Oxylabs retrieves an enterprise list with proxy credentials", () =>
  Effect.gen(function* () {
    const { fetcher, requests } = mock([[{ ip: "192.0.2.1", port: "60000" }]]);
    const [entry] = yield* withProviderFetch(
      loadProviderProxies("oxylabs", {
        ...values,
        protocol: ProxyProto_Type.HTTP,
      }),
      fetcher,
    );
    assert.equal(
      requests[0]?.headers?.["Authorization"],
      `Basic ${btoa("proxy-user:private:password@")}`,
    );
    assert.ok(entry);
    assert.equal(entry.password, values.password);
    assert.equal(entry.address, "inet://192.0.2.1:60000");
  }),
);

effectTest(
  "Thordata imports ISP credentials and rejects business-level errors",
  () =>
    Effect.gen(function* () {
      const success = mock([
        {
          code: 200,
          data: [
            {
              ip: "192.0.2.1",
              port: 6666,
              user: "isp-user",
              pwd: "isp-password",
            },
          ],
        },
      ]);
      assert.equal(
        (yield* withProviderFetch(
          loadProviderProxies("thordata", values),
          success.fetcher,
        ))[0]?.username,
        "isp-user",
      );
      assert.equal(success.requests[0]?.method, "POST");
      assert.equal(success.requests[0].headers?.["sign"], "account-sign");
      const failure = mock([
        { code: 500, msg: "secret vendor details", data: [] },
      ]);
      yield* expectReason(
        loadProviderProxies("thordata", values),
        failure.fetcher,
        "rejected",
      );
    }),
);

effectTest(
  "provider imports reject malformed endpoints, invalid limits and empty results",
  () =>
    Effect.gen(function* () {
      for (const limit of [0, 1.5, 10_001, Number.NaN]) {
        const { fetcher, requests } = mock([]);
        yield* expectReason(
          loadProviderProxies("webshare", { ...values, limit }),
          fetcher,
          "limit",
        );
        assert.equal(requests.length, 0);
      }
      const malformed = mock([
        { results: [{ ...webProxy, port: 0 }], next: null },
      ]);
      yield* expectReason(
        loadProviderProxies("webshare", values),
        malformed.fetcher,
        "response",
      );
      const empty = mock([{ results: [], next: null }]);
      yield* expectReason(
        loadProviderProxies("webshare", values),
        empty.fetcher,
        "empty",
      );
    }),
);

test("repeated imports skip existing entries while retaining different credentials", () => {
  const first = {
    type: ProxyProto_Type.SOCKS5,
    address: "inet://192.0.2.1:1080",
    username: "user",
    password: "first",
  };
  const second = { ...first, password: "second" };
  assert.deepEqual(newProviderProxies([first, first, second], [first]), [
    second,
  ]);
});

const order: SellerOrder = {
  product: "ipv4",
  country: "USA",
  period: "1m",
  quantity: 5,
  coupon: "SOULFIREMC",
};
const quote = { total: 9, balance: 20, currency: "USD" };
const sellerQuoteResponse = { status: "success", data: quote };

effectTest(
  "Proxy-Seller quotes and purchases with the affiliate coupon using balance only",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock([
        sellerQuoteResponse,
        sellerQuoteResponse,
        { status: "success", data: { orderId: "order-456" } },
      ]);
      const displayed = yield* withProviderFetch(
        quoteSellerOrder(values.apiKey, order),
        fetcher,
      );
      const id = yield* withProviderFetch(
        purchaseSellerOrder(values.apiKey, order, displayed),
        fetcher,
      );
      assert.equal(id, "order-456");
      assert.equal(requests.length, 3);
      for (const request of requests) {
        const requestBody = request.body;
        assert.ok(requestBody != null, "No request body");
        const body = yield* decodeOrderBody(requestBody);
        assert.equal(body.coupon, "SOULFIREMC");
        assert.equal(body.paymentId, "balance");
        assert.equal(body.quantity, 5);
        assert.equal(body.sectionCode, "ipv4");
        assert.equal(body.periodId, "1m");
      }
      assert.ok(requests[2]?.url.endsWith("/order/make"));
    }),
);

effectTest(
  "a removed coupon stays removed and price checks never place an order",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock([sellerQuoteResponse]);
      yield* withProviderFetch(
        quoteSellerOrder(values.apiKey, { ...order, coupon: "" }),
        fetcher,
      );
      const requestBody = requests[0]?.body;
      assert.ok(requestBody != null, "No request body");
      const body = yield* decodeOrderBody(requestBody);
      assert.equal(body.coupon, "");
      assert.ok(
        requests.every((request) => request.url.endsWith("/order/calc")),
      );
    }),
);

effectTest(
  "price or currency changes and insufficient balance prevent a purchase",
  () =>
    Effect.gen(function* () {
      for (const changed of [
        { ...quote, total: 10 },
        { ...quote, currency: "EUR" },
        { ...quote, balance: 1 },
      ]) {
        const { fetcher, requests } = mock([
          { status: "success", data: changed },
        ]);
        yield* expectReason(
          purchaseSellerOrder(values.apiKey, order, quote),
          fetcher,
          "priceChanged",
        );
        assert.equal(requests.length, 1);
        assert.ok(requests[0]?.url.endsWith("/order/calc"));
      }
    }),
);

effectTest(
  "invalid quantities and provider business failures cannot place orders",
  () =>
    Effect.gen(function* () {
      for (const quantity of [0, 0.5, 10_001]) {
        const { fetcher, requests } = mock([]);
        yield* Effect.flip(
          withProviderFetch(
            quoteSellerOrder(values.apiKey, { ...order, quantity }),
            fetcher,
          ),
        );
        assert.equal(requests.length, 0);
      }
      const failure = mock([
        { status: "error", data: null, errors: [{ message: "key=secret" }] },
      ]);
      assert.equal(
        (yield* Effect.flip(
          withProviderFetch(
            quoteSellerOrder(values.apiKey, order),
            failure.fetcher,
          ),
        )).message,
        "Provider request failed: rejected",
      );
    }),
);

effectTest("HTTP and JSON errors do not expose provider secrets", () =>
  Effect.gen(function* () {
    for (const status of [401, 403, 429, 500]) {
      const fetcher: ProviderFetch = () =>
        runTestPromise(Effect.succeed({ status, body: "secret-key" }));
      const cause = yield* Effect.flip(
        withProviderFetch(
          providerJsonEffect({
            url: "https://proxy.webshare.io/api/v2/proxy/list/",
            method: "GET",
          }).pipe(Effect.asVoid),
          fetcher,
        ),
      );
      assert.ok(
        Schema.is(ProviderApiError)(cause) &&
          cause.reason ===
            (status >= 500
              ? "response"
              : status === 429
                ? "rejected"
                : "authentication") &&
          !cause.message.includes("secret-key"),
      );
    }
  }),
);

effectTest("Proxy-Seller never retries an uncertain purchase", () =>
  Effect.gen(function* () {
    for (const failure of ["network", "server"] as const) {
      let purchases = 0;
      const fetcher: ProviderFetch = (request) =>
        runTestPromise(
          Effect.suspend(() => {
            if (request.url.endsWith("/order/calc"))
              return Effect.succeed({
                status: 200,
                body: stringifyJson(sellerQuoteResponse),
              });
            purchases++;
            return failure === "network"
              ? Effect.fail(
                  FixtureError.make({
                    message: "private-key in network error",
                  }),
                )
              : Effect.succeed({
                  status: 502,
                  body: "private account details",
                });
          }),
        );
      const { reason, sent } = yield* Effect.flip(
        withProviderFetch(
          purchaseSellerOrder(values.apiKey, order, quote),
          fetcher,
        ),
      );
      assert.equal(reason, failure === "network" ? "network" : "response");
      assert.equal(sent, true);
      assert.equal(purchases, 1);
    }
  }),
);
