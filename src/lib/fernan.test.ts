import { expectSuccess } from "@/tests/expect-success";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Result, Schema } from "effect";
import { stringifyJson } from "@/lib/json";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import {
  fetchFernanPurchase,
  fernanPurchaseAccounts,
  fernanPurchaseLimit,
  purchaseFernanAccounts,
  type FernanProduct,
  type FernanPurchase,
} from "./fernan.ts";
import {
  validateProviderRequest,
  type ProviderRequest,
} from "./provider-request-policy.ts";
import {
  ProviderApiError,
  withProviderFetch,
  type ProviderFetch,
} from "./provider-request.ts";

const parseJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

const id = "550e8400-e29b-41d4-a716-446655440000";
const product: FernanProduct = {
  product_id: 1,
  product_name: "Cookie accounts",
  category: "cookie",
  count: 100,
  price: 100,
  purchase_limit: 5,
};
const delivered: FernanPurchase = {
  purchase_id: id,
  products: [
    {
      data: btoa(
        "login.live.com\tFALSE\t/\tTRUE\t0\t__Host-MSAAUTHP\tcookie-value",
      ),
      access_token: "test-access-token",
    },
  ],
  total_cost: 190,
  balance_after: 810,
};

function mock(
  change: {
    price?: number;
    remaining?: number;
    cooling?: boolean;
    balance?: number;
    error?: boolean;
  } = {},
) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = (request) =>
    runTestPromise(
      Effect.sync(() => {
        assert.ok(Result.isSuccess(validateProviderRequest(request)));
        requests.push(request);
        const path = new URL(request.url).pathname;
        let data: unknown;
        if (path.endsWith("/user/me"))
          data = { balance: change.balance ?? 1000 };
        else if (path.endsWith("/store/stock"))
          data = { stock: [{ ...product, price: change.price ?? 100 }] };
        else if (path.endsWith("/store/cooldown"))
          data = {
            cooldowns: [
              {
                product_id: 1,
                remaining_allowed: change.remaining ?? 5,
                on_cooldown: change.cooling ?? false,
              },
            ],
          };
        else if (path.endsWith("/store/purchases"))
          data = {
            purchases: [{ purchase_id: id, product_name: "Cookie accounts" }],
          };
        else if (path.endsWith("/store/purchase")) {
          if (change.error)
            return {
              status: 409,
              body: stringifyJson({
                success: false,
                data: { error: "Purchase conflict" },
              }),
            };
          data = delivered;
        } else data = { purchase: delivered };
        return { status: 200, body: stringifyJson({ success: true, data }) };
      }),
    );
  return { requests, fetcher };
}

effectTest(
  "Fernan purchase requests include the documented SOULFIRE referral code",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock();
      const result = yield* withProviderFetch(
        purchaseFernanAccounts("private-key", product, 2, 200, "SOULFIRE"),
        fetcher,
      );
      assert.equal(result.purchase_id, id);
      assert.equal(result.products.length, 1);
      assert.equal(result.balance_after, 810);
      const purchases = requests.filter((request) => request.method === "POST");
      const [purchase] = purchases;
      assert.equal(purchases.length, 1);
      assert.ok(purchase?.body);
      assert.equal(
        purchase.url,
        "https://api.fernan.club/api/v1/store/purchase",
      );
      const body = yield* parseJson(purchase.body);
      assert.deepEqual(body, {
        product_id: 1,
        amount: 2,
        referral_code: "SOULFIRE",
      });
      assert.equal(purchases[0]?.headers?.["X-API-Key"], "private-key");
    }),
);

effectTest("Fernan omits a removed referral code", () =>
  Effect.gen(function* () {
    const { fetcher, requests } = mock();
    yield* withProviderFetch(
      purchaseFernanAccounts("key", product, 1, 100, ""),
      fetcher,
    );
    const body = yield* parseJson(requests.at(-1)?.body ?? "");
    assert.deepEqual(body, {
      product_id: 1,
      amount: 1,
    });
  }),
);

test("Fernan enforces stock, cooldown, purchase and endpoint limits", () => {
  assert.equal(
    fernanPurchaseLimit(product, [
      { product_id: 1, remaining_allowed: 3, on_cooldown: false },
    ]),
    3,
  );
  assert.equal(
    fernanPurchaseLimit({ ...product, count: 1 }, [
      { product_id: 1, remaining_allowed: 3, on_cooldown: false },
    ]),
    1,
  );
  assert.equal(
    fernanPurchaseLimit(product, [
      { product_id: 1, remaining_allowed: 5, on_cooldown: true },
    ]),
    0,
  );
  assert.equal(fernanPurchaseLimit(product, []), 0);
});

effectTest(
  "Fernan blocks invalid or stale purchases before the paid request",
  () =>
    Effect.gen(function* () {
      for (const change of [
        { price: 101 },
        { remaining: 0 },
        { cooling: true },
        { balance: 1 },
      ]) {
        const { fetcher, requests } = mock(change);
        yield* Effect.flip(
          withProviderFetch(
            purchaseFernanAccounts("key", product, 2, 200, "SOULFIRE"),
            fetcher,
          ),
        );
        assert.equal(
          requests.some((request) => request.method === "POST"),
          false,
        );
      }
      for (const amount of [0, 1.5, 101]) {
        const { fetcher, requests } = mock();
        yield* Effect.flip(
          withProviderFetch(
            purchaseFernanAccounts("key", product, amount, 200, "SOULFIRE"),
            fetcher,
          ),
        );
        assert.equal(requests.length, 0);
      }
    }),
);

effectTest("Fernan never retries a rejected paid request", () =>
  Effect.gen(function* () {
    const { fetcher, requests } = mock({ error: true });
    assert.equal(
      (yield* Effect.flip(
        withProviderFetch(
          purchaseFernanAccounts("key", product, 1, 100, "SOULFIRE"),
          fetcher,
        ),
      )).reason,
      "rejected",
    );
    assert.equal(
      requests.filter((request) => request.method === "POST").length,
      1,
    );
  }),
);

effectTest(
  "only a failed paid request leaves a Fernan purchase uncertain",
  () =>
    Effect.gen(function* () {
      for (const [failing, sent] of [
        ["/user/me", undefined],
        ["/store/purchase", true],
      ] as const) {
        const { fetcher: base } = mock();
        const fetcher: ProviderFetch = (request, signal) =>
          new URL(request.url).pathname.endsWith(failing)
            ? FixtureError.make({ message: "connection lost" }).pipe(
                Effect.fail,
                runTestPromise,
              )
            : base(request, signal);
        const error = yield* Effect.flip(
          withProviderFetch(
            purchaseFernanAccounts("key", product, 1, 100, ""),
            fetcher,
          ),
        );
        assert.ok(
          Schema.is(ProviderApiError)(error) &&
            error.reason === "network" &&
            error.sent === sent,
        );
      }
    }),
);

test("Fernan imports delivered access tokens and decodes cookie files", () => {
  assert.deepEqual(
    expectSuccess(fernanPurchaseAccounts(delivered, "access-token")),
    {
      payload: ["test-access-token"],
      credentialType: AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
    },
  );
  const cookies = expectSuccess(fernanPurchaseAccounts(delivered, "cookies"));
  assert.equal(
    cookies.credentialType,
    AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
  );
  assert.equal(
    cookies.payload[0],
    "login.live.com\tFALSE\t/\tTRUE\t0\t__Host-MSAAUTHP\tcookie-value",
  );
  assert.ok(
    Result.isFailure(
      fernanPurchaseAccounts({ ...delivered, products: [] }, "cookies"),
    ),
  );
  assert.ok(
    Result.isFailure(
      fernanPurchaseAccounts(
        { ...delivered, products: [{ data: "!invalid!" }] },
        "cookies",
      ),
    ),
  );
});

effectTest(
  "Fernan can recover an existing purchase without placing another order",
  () =>
    Effect.gen(function* () {
      const { fetcher, requests } = mock();
      const purchase = yield* withProviderFetch(
        fetchFernanPurchase("key", id),
        fetcher,
      );
      assert.equal(purchase.products[0]?.access_token, "test-access-token");
      assert.equal(requests.length, 1);
      assert.equal(requests[0]?.method, "GET");
    }),
);

test("the desktop bridge cannot retrieve or regenerate Fernan API keys", () => {
  for (const [path, method] of [
    ["user/key", "GET"],
    ["user/key/regenerate", "POST"],
  ] as const)
    assert.ok(
      Result.isFailure(
        validateProviderRequest({
          url: `https://api.fernan.club/api/v1/${path}`,
          method,
        }),
      ),
    );
});
