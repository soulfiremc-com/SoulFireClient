import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, Effect } from "effect";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { stringifyJson } from "./json.ts";
import { ravealtsStock } from "./ravealts.ts";
import { withProviderFetch, type ProviderFetch } from "./provider-request.ts";
import {
  type ProviderRequest,
  validateProviderRequest,
} from "./provider-request-policy.ts";

function mock(status: number, body: unknown) {
  const requests: ProviderRequest[] = [];
  const fetcher: ProviderFetch = (request) =>
    runTestPromise(
      Effect.sync(() => {
        assert.ok(Result.isSuccess(validateProviderRequest(request)));
        requests.push(request);
        return { status, body: stringifyJson(body) };
      }),
    );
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
    const stock = yield* withProviderFetch(ravealtsStock, fetcher);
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
      const error = yield* Effect.flip(
        withProviderFetch(ravealtsStock, fetcher),
      );
      assert.equal(error.reason, "response");
    }
  }),
);

test("only the Ravealts store products endpoint is allowed", () => {
  assert.ok(
    Result.isSuccess(
      validateProviderRequest({
        url: "https://ravealts.com/api/store/products",
        method: "GET",
      }),
    ),
  );
  for (const [url, method] of [
    ["https://api.ravealts.com/alts/stock", "GET"],
    ["https://api.ravealts.com/alts/purchase", "POST"],
    ["https://ravealts.com/api/store/me/credits", "GET"],
    ["https://ravealts.com/api/store/products", "POST"],
  ] as const)
    assert.ok(Result.isFailure(validateProviderRequest({ url, method })));
});
