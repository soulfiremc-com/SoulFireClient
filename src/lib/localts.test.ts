import { expectSuccess } from "@/tests/expect-success";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Result, Schema } from "effect";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import {
  fetchLocaltsBalance,
  fetchLocaltsProducts,
  fetchLocaltsOrder,
  localtsOrderAccounts,
  localtsPrice,
  purchaseLocaltsAccounts,
  type LocaltsOrder,
  type LocaltsProduct,
} from "./localts.ts";
import {
  ProviderApiError,
  withProviderFetch,
  type ProviderFetch,
} from "./provider-request.ts";
import {
  validateProviderRequest,
  type ProviderRequest,
} from "./provider-request-policy.ts";
import { stringifyJson } from "@/lib/json";
import { untilAborted } from "@/tests/deferred";

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

const product: LocaltsProduct = {
  id: "cookie-alts",
  name: "Cookie accounts",
  category: "Minecraft (Non-Full Access)",
  priceInCredits: 10,
  stock: 100,
  type: "Text",
  quantityDiscounts: { "5": 10, "10": 20 },
  access: "nonFullAccess",
};
const packaged: LocaltsOrder = {
  "order-id": "order-123",
  status: "PACKAGED",
  "order-status": "COMPLETE",
  items: [{ id: "item-1", content: "cookie-value" }],
};

function mock(
  overrides: {
    price?: number;
    balance?: number;
    stock?: number;
    order?: unknown;
    purchase?: unknown;
  } = {},
) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = (request) =>
    runTestPromise(
      Effect.sync(() => {
        assert.ok(Result.isSuccess(validateProviderRequest(request)));
        requests.push(request);
        const url = new URL(request.url);
        let data: unknown;
        if (url.pathname === "/v1/products")
          data = {
            success: true,
            products: [
              {
                ...product,
                priceInCredits: overrides.price ?? product.priceInCredits,
                stock: overrides.stock ?? product.stock,
              },
            ],
          };
        else if (url.pathname === "/v1/me")
          data = {
            success: true,
            username: "customer",
            balance: overrides.balance ?? 1000,
          };
        else if (url.pathname === "/v1/orders/get-order")
          data = overrides.order ?? { success: true, ...packaged };
        else
          data = overrides.purchase ?? { success: true, orderId: "order-123" };
        return { status: 200, body: stringifyJson(data) };
      }),
    );
  return { requests, fetcher };
}

test("Localts pricing applies the highest eligible quantity tier", () => {
  assert.equal(expectSuccess(localtsPrice(product, 1)), 10);
  assert.equal(expectSuccess(localtsPrice(product, 4)), 40);
  assert.equal(expectSuccess(localtsPrice(product, 5)), 45);
  assert.equal(expectSuccess(localtsPrice(product, 10)), 80);
  for (const invalid of [0, -1, 1.5, 1001, Number.NaN])
    assert.ok(Result.isFailure(localtsPrice(product, invalid)));
});

effectTest(
  "Localts verifies stock, balance and price before one credit-funded purchase",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock();
      const orderId = yield* withProviderFetch(
        purchaseLocaltsAccounts("private-key", product, 5, 45),
        fetcher,
      );
      assert.equal(orderId, "order-123");
      const purchases = requests.filter((request) => request.method === "POST");
      assert.equal(purchases.length, 1);
      const [purchase] = purchases;
      assert.ok(purchase);
      assert.equal(
        purchase.url,
        "https://localts.store/v1/products/cookie-alts/purchase?amount=5",
      );
      assert.equal(purchase.headers?.["X-API-Key"], "private-key");
      assert.equal(purchase.body, undefined);
      assert.equal(new URL(purchase.url).searchParams.has("affiliate"), false);
      assert.equal(new URL(purchase.url).searchParams.has("campaign"), false);
    }),
);

effectTest(
  "Localts will not buy after a price change, insufficient balance or stock loss",
  () =>
    Effect.gen(function* () {
      for (const change of [{ price: 11 }, { balance: 1 }, { stock: 0 }]) {
        const { fetcher, requests } = mock(change);
        yield* Effect.flip(
          withProviderFetch(
            purchaseLocaltsAccounts("key", product, 1, 10),
            fetcher,
          ),
        );
        assert.equal(
          requests.some((request) => request.method === "POST"),
          false,
        );
      }
    }),
);

effectTest(
  "Localts business errors cannot masquerade as successful orders",
  () =>
    Effect.gen(function* () {
      const { fetcher } = mock({
        purchase: { success: false, error: "secret account details" },
      });
      assert.equal(
        (yield* Effect.flip(
          withProviderFetch(
            purchaseLocaltsAccounts("key", product, 1, 10),
            fetcher,
          ),
        )).message,
        "Provider request failed: rejected",
      );
    }),
);

effectTest("Localts order IDs are encoded and verified before importing", () =>
  Effect.gen(function* () {
    const { fetcher, requests } = mock();
    const result = yield* withProviderFetch(
      fetchLocaltsOrder("key", "order-123"),
      fetcher,
    );
    assert.equal(result["order-id"], "order-123");
    assert.ok(requests[0]);
    assert.equal(new URL(requests[0].url).searchParams.get("id"), "order-123");
    assert.equal(
      (yield* Effect.flip(
        withProviderFetch(
          fetchLocaltsOrder("key", "other&amount=999"),
          fetcher,
        ),
      )).reason,
      "response",
    );
  }),
);

effectTest(
  "Localts cookie tokens become cookie JSON accepted by the account importer",
  () =>
    Effect.gen(function* () {
      const result = expectSuccess(localtsOrderAccounts(packaged, "cookies"));
      assert.equal(
        result.credentialType,
        AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
      );
      assert.ok(result.payload[0]);
      const cookies = yield* decodeJson(result.payload[0]);
      assert.deepEqual(cookies, [
        {
          domain: "login.live.com",
          name: "__Host-MSAAUTHP",
          value: "cookie-value",
        },
      ]);
      const exportedCookies =
        '[{"domain":"login.live.com","name":"__Host-MSAAUTHP","value":"cookie"}]';
      assert.equal(
        expectSuccess(
          localtsOrderAccounts(
            { ...packaged, items: [{ id: "1", content: exportedCookies }] },
            "cookies",
          ),
        ).payload[0],
        exportedCookies,
      );
    }),
);

test("Localts preserves account credential content and delivered items on partial refunds", () => {
  const order = {
    ...packaged,
    "order-status": "PARTIALLY_REFUNDED" as const,
    items: [{ id: "1", content: "user@example.com:password:otp" }],
  };
  const result = expectSuccess(localtsOrderAccounts(order, "credentials"));
  assert.equal(
    result.credentialType,
    AccountTypeCredentials.MICROSOFT_JAVA_CREDENTIALS,
  );
  assert.deepEqual(result.payload, ["user@example.com:password:otp"]);
});

test("Localts does not import pending, packaging or fully refunded orders", () => {
  for (const order of [
    { ...packaged, status: "PENDING" as const },
    { ...packaged, status: "PACKAGING" as const },
    { ...packaged, "order-status": "PENDING" as const },
    { ...packaged, "order-status": "PROCESSING" as const },
    { ...packaged, "order-status": "REFUNDED" as const },
    { ...packaged, items: [] },
  ])
    assert.ok(Result.isFailure(localtsOrderAccounts(order, "cookies")));
});

effectTest(
  "Localts empty keys do not trigger authenticated balance requests",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock();
      assert.equal(
        (yield* Effect.flip(
          withProviderFetch(fetchLocaltsBalance(" "), fetcher),
        )).reason,
        "authentication",
      );
      assert.equal(requests.length, 0);
    }),
);

effectTest(
  "Localts aborts sibling preflight requests after failure and never purchases",
  () =>
    Effect.gen(function* () {
      const requests: ProviderRequest[] = [];
      let productsAborted = false;
      const fetcher: ProviderFetch = (request, signal) =>
        runTestPromise(
          Effect.suspend(() => {
            requests.push(request);
            if (!request.url.endsWith("/products"))
              return Effect.fail(ProviderApiError.new("authentication"));
            const aborted = signal;
            assert.ok(aborted != null, "Expected signal to exist");
            aborted.addEventListener(
              "abort",
              () => {
                productsAborted = true;
              },
              { once: true },
            );
            return Effect.promise(() => untilAborted(aborted)).pipe(
              Effect.as({
                status: 200,
                body: stringifyJson({ success: true, products: [product] }),
              }),
            );
          }),
        );
      assert.equal(
        (yield* Effect.flip(
          withProviderFetch(
            purchaseLocaltsAccounts("key", product, 1, 10),
            fetcher,
          ),
        )).reason,
        "authentication",
      );
      assert.equal(productsAborted, true);
      assert.equal(
        requests.some((request) => request.method === "POST"),
        false,
      );
    }),
);

effectTest("Localts does not retry an uncertain paid request", () =>
  Effect.gen(function* () {
    for (const failure of ["network", "server"] as const) {
      const { fetcher: baseFetcher } = mock();
      let purchases = 0;
      const fetcher: ProviderFetch = (request, signal) => {
        if (request.method !== "POST") return baseFetcher(request, signal);
        return runTestPromise(
          Effect.suspend(() => {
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
      };
      const { reason, message, sent } = yield* Effect.flip(
        withProviderFetch(
          purchaseLocaltsAccounts("key", product, 1, 10),
          fetcher,
        ),
      );
      assert.equal(reason, failure === "network" ? "network" : "response");
      assert.equal(
        message,
        `Provider request failed: ${failure === "network" ? "network" : "response"}`,
      );
      assert.equal(sent, true);
      assert.equal(purchases, 1);
    }
  }),
);

effectTest(
  "Localts loads its catalog with the API key and keeps only account products",
  () =>
    Effect.gen(function* () {
      const requests: ProviderRequest[] = [];
      const fetcher: ProviderFetch = (request) =>
        runTestPromise(
          Effect.sync(() => {
            assert.ok(Result.isSuccess(validateProviderRequest(request)));
            requests.push(request);
            const base = { priceInCredits: 1, stock: 1, type: "Text" };
            return {
              status: 200,
              body: stringifyJson({
                success: true,
                products: [
                  {
                    ...base,
                    id: "nfa",
                    name: "NFA",
                    category: "Minecraft (Non-Full Access)",
                  },
                  {
                    ...base,
                    id: "mfa",
                    name: "MFA",
                    category: "Minecraft (Full Access)",
                  },
                  { ...base, id: "vpn", name: "VPN", category: "VPN" },
                  {
                    ...base,
                    id: "coins",
                    name: "Coins",
                    category: "Skyblock Coins",
                  },
                  {
                    ...base,
                    id: "proto",
                    name: "Proto",
                    category: "constructor",
                  },
                  {
                    ...base,
                    id: "like",
                    name: "Like",
                    category: "Minecraft Full Access",
                  },
                ],
              }),
            };
          }),
        );
      const products = yield* withProviderFetch(
        fetchLocaltsProducts(" key "),
        fetcher,
      );
      assert.deepEqual(
        products.map((entry) => [entry.id, entry.access]),
        [
          ["nfa", "nonFullAccess"],
          ["mfa", "fullAccess"],
        ],
      );
      assert.equal(requests[0]?.headers?.["X-API-Key"], "key");
      assert.equal(
        (yield* Effect.flip(
          withProviderFetch(fetchLocaltsProducts(" "), fetcher),
        )).reason,
        "authentication",
      );
      assert.equal(requests.length, 1);
    }),
);
