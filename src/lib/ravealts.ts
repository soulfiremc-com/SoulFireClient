import { Effect, Schema } from "effect";
import {
  ProviderApiError,
  providerJsonEffect,
  runProviderEffect,
  type ProviderFetch,
  withProviderHttp,
} from "@/lib/provider-request.ts";

// Ravealts has no public purchase API. Its shop lists live stock here, and
// users buy on ravealts.com.
const RAVEALTS_PRODUCTS_URL = "https://ravealts.com/api/store/products";

const amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
const productSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  // Prices are in Ravealts credits.
  price: amount,
  category: Schema.String,
  stockCount: amount.check(Schema.isInt()),
  restockSoon: Schema.optional(Schema.Boolean),
});
export type RavealtsProduct = (typeof productSchema)["Type"];

const productsSchema = Schema.Struct({
  success: Schema.Literal(true),
  data: Schema.Array(productSchema),
});

const productsEffect = Effect.gen(function* () {
  const response = yield* providerJsonEffect({
    url: RAVEALTS_PRODUCTS_URL,
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const { data } = yield* Schema.decodeUnknownEffect(productsSchema)(
    response,
  ).pipe(Effect.mapError(() => ProviderApiError.new("response")));
  return data;
});

export const loadRavealtsStock = withProviderHttp(productsEffect);

export function fetchRavealtsStock(
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<readonly RavealtsProduct[]> {
  return runProviderEffect(productsEffect, signal, fetcher);
}
