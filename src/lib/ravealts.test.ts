import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { effectTest } from "@/tests/effect-test";
import { ravealtsStock } from "./ravealts.ts";
import {
  providerFetchLayer,
  type ProviderFetch,
  type ProviderHttp,
} from "./provider-request.ts";
import {
  type ProviderRequest,
  validateProviderRequest,
} from "./provider-request-policy.ts";

const withFetcher = <A, E>(
  effect: Effect.Effect<A, E, ProviderHttp>,
  fetcher: ProviderFetch,
) => Effect.provide(effect, providerFetchLayer(fetcher));

function mock(status: number, body: unknown) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = async (request) => {
    validateProviderRequest(request);
    requests.push(request);
    return { status, body: JSON.stringify(body) };
  };
  return { requests, fetcher };
}

effectTest("Ravealts stock comes from the public store products endpoint", () =>
  Effect.gen(function* () {
    const { requests, fetcher } = mock(200, {
      success: true,
      data: [
        {
          id: "de1a7417",
          name: "Not BanChecked Cookies",
          price: 7,
          category: "Cookies",
          stock_mode: "db",
          restockSoon: false,
          stockCount: 76,
        },
        {
          id: "918027450129476",
          name: "100m Donut money",
          price: 153,
          category: "DonutSMP",
          stock_mode: "order_form",
          restockSoon: false,
          stockCount: 5,
          buyerPrompt: "Minecraft username",
          buyerInputKind: "minecraft",
        },
      ],
    });
    const stock = yield* withFetcher(ravealtsStock, fetcher);
    assert.deepEqual(
      stock.map((entry) => [entry.category, entry.price, entry.stockCount]),
      [
        ["Cookies", 7, 76],
        ["DonutSMP", 153, 5],
      ],
    );
    assert.equal(requests[0]?.url, "https://ravealts.com/api/store/products");
    assert.equal(requests[0].method, "GET");
  }),
);

effectTest("unexpected Ravealts stock responses are rejected", () =>
  Effect.gen(function* () {
    for (const [status, body] of [
      [200, { success: false, data: [] }],
      [200, { success: true, data: [{ id: "x", name: "y" }] }],
      [
        200,
        {
          success: true,
          data: [
            { id: "x", name: "y", price: -1, category: "c", stockCount: 1 },
          ],
        },
      ],
      [503, { success: true, data: [] }],
    ] as const) {
      const { fetcher } = mock(status, body);
      const error = yield* Effect.flip(withFetcher(ravealtsStock, fetcher));
      assert.equal(error.reason, "response");
    }
  }),
);

test("only the Ravealts store products endpoint is allowed", () => {
  validateProviderRequest({
    url: "https://ravealts.com/api/store/products",
    method: "GET",
  });
  for (const [url, method] of [
    ["https://api.ravealts.com/alts/stock", "GET"],
    ["https://api.ravealts.com/alts/purchase", "POST"],
    ["https://ravealts.com/api/store/me/credits", "GET"],
    ["https://ravealts.com/api/store/products", "POST"],
  ] as const)
    assert.throws(() => {
      validateProviderRequest({ url, method });
    });
});
