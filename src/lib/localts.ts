import { Effect, Schema, Record as Rec } from "effect";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import {
  ProviderApiError,
  providerJsonEffect,
  runProviderEffect,
  sentRequest,
  type ProviderFetch,
} from "@/lib/provider-request.ts";
import { stringifyJson } from "@/lib/json.ts";

// Contract: https://localts.store/api-docs (authenticated documentation).
const base = "https://localts.store/v1";
const productSchema = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[\w-]+$/u)),
  name: Schema.String,
  category: Schema.String,
  priceInCredits: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
    Schema.isFinite(),
  ),
  stock: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThanOrEqualTo(0),
  ),
  type: Schema.String,
  quantityDiscounts: Schema.optional(
    Schema.Record(
      Schema.String.check(Schema.isPattern(/^[1-9]\d*$/u)),
      Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
        Schema.isLessThanOrEqualTo(100),
      ),
    ),
  ),
});
// Localts also sells VPNs and SkyBlock coins. Only these categories hold
// Minecraft accounts. Match them exactly: "Non-Full Access" contains
// "Full Access".
const ACCOUNT_CATEGORIES: ReadonlyMap<string, LocaltsAccess> = new Map([
  ["Minecraft (Full Access)", "fullAccess"],
  ["Minecraft (Non-Full Access)", "nonFullAccess"],
]);
export type LocaltsAccess = "fullAccess" | "nonFullAccess";
export type LocaltsProduct = (typeof productSchema)["Type"] & {
  access: LocaltsAccess;
};
const localtsOrderSchema = Schema.Struct({
  "order-id": Schema.String,
  status: Schema.Literals(["PENDING", "PACKAGING", "PACKAGED"]),
  "order-status": Schema.Literals([
    "PENDING",
    "PROCESSING",
    "COMPLETE",
    "PARTIALLY_REFUNDED",
    "REFUNDED",
  ]),
  items: Schema.Struct({ id: Schema.String, content: Schema.String }).pipe(
    Schema.Array,
    Schema.mutable,
    Schema.optional,
  ),
});
export type LocaltsOrder = (typeof localtsOrderSchema)["Type"];

function parse<T>(schema: Schema.ConstraintDecoder<T>, value: unknown) {
  return Schema.decodeUnknownEffect(schema, { errors: "all" })(value).pipe(
    Effect.mapError(() => ProviderApiError.new("response")),
  );
}

function request(path: string, key: string, method: "GET" | "POST") {
  return Effect.gen(function* () {
    const response = yield* providerJsonEffect({
      url: `${base}${path}`,
      method,
      headers: { "X-API-Key": key.trim() },
    });
    const result = yield* parse(
      Schema.Struct({ success: Schema.Boolean }),
      response,
    );
    if (!result.success) return yield* ProviderApiError.new("rejected");
    return response;
  });
}

// The catalog needs the API key. Without it, Cloudflare answers with a 403
// page.
const productsEffect = (key: string) =>
  Effect.gen(function* () {
    if (!key.trim()) return yield* ProviderApiError.new("authentication");
    const response = yield* request("/products", key, "GET");
    const { products } = yield* parse(
      Schema.Struct({ products: Schema.Array(productSchema) }),
      response,
    );
    return products.flatMap((product): LocaltsProduct[] => {
      const access = ACCOUNT_CATEGORIES.get(product.category);
      return access ? [{ ...product, access }] : [];
    });
  });
const balanceEffect = (key: string) =>
  Effect.gen(function* () {
    if (!key.trim()) return yield* ProviderApiError.new("authentication");
    const response = yield* request("/me", key, "GET");
    return (yield* parse(
      Schema.Struct({
        balance: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isFinite(),
        ),
      }),
      response,
    )).balance;
  });

export function fetchLocaltsProducts(
  key: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<LocaltsProduct[]> {
  return runProviderEffect(productsEffect(key), signal, fetcher);
}

export function fetchLocaltsBalance(
  key: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<number> {
  return runProviderEffect(balanceEffect(key), signal, fetcher);
}

export function localtsPrice(product: LocaltsProduct, amount: number): number {
  if (!Number.isInteger(amount) || amount < 1 || amount > 1000)
    throw ProviderApiError.new("limit");
  const tier = Rec.toEntries(product.quantityDiscounts ?? {})
    .filter(([quantity]) => Number(quantity) <= amount)
    .toSorted(([a], [b]) => Number(b) - Number(a))[0];
  return Number(
    (product.priceInCredits * amount * (1 - (tier?.[1] ?? 0) / 100)).toFixed(8),
  );
}

export function purchaseLocaltsAccounts(
  key: string,
  product: LocaltsProduct,
  amount: number,
  expectedTotal: number,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<string> {
  return runProviderEffect(
    Effect.gen(function* () {
      yield* Effect.try({
        try: () => localtsPrice(product, amount),
        catch: () => ProviderApiError.new("limit"),
      });
      const [products, balance] = yield* Effect.all(
        [productsEffect(key), balanceEffect(key)],
        { concurrency: "unbounded" },
      );
      const current = products.find((entry) => entry.id === product.id);
      if (!current || current.stock < amount)
        return yield* ProviderApiError.new("empty");
      if (
        localtsPrice(current, amount) !== expectedTotal ||
        balance < expectedTotal
      )
        return yield* ProviderApiError.new("priceChanged");
      return yield* sentRequest(
        Effect.gen(function* () {
          const result = yield* request(
            `/products/${current.id}/purchase?amount=${amount}`,
            key,
            "POST",
          );
          return (yield* parse(
            Schema.Struct({
              orderId: Schema.String.check(Schema.isMinLength(1)),
            }),
            result,
          )).orderId;
        }),
      );
    }),
    signal,
    fetcher,
  );
}

export function fetchLocaltsOrder(
  key: string,
  id: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<LocaltsOrder> {
  return runProviderEffect(
    Effect.gen(function* () {
      const response = yield* request(
        `/orders/get-order?${new URLSearchParams({ id })}`,
        key,
        "GET",
      );
      const order = yield* parse(localtsOrderSchema, response);
      if (order["order-id"] !== id)
        return yield* ProviderApiError.new("response");
      return order;
    }),
    signal,
    fetcher,
  );
}

export function fetchLocaltsOrders(
  key: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<{ id: string; productId: string }[]> {
  return runProviderEffect(
    Effect.gen(function* () {
      const response = yield* request("/orders?page=0&size=25", key, "GET");
      return (yield* parse(
        Schema.Struct({
          orders: Schema.Struct({
            id: Schema.String,
            productId: Schema.String,
          }).pipe(Schema.Array, Schema.mutable),
        }),
        response,
      )).orders;
    }),
    signal,
    fetcher,
  );
}

export const LOCALTS_IMPORT_FORMATS = [
  "cookies",
  "credentials",
  "refresh-token",
  "access-token",
] as const;
export type LocaltsImportFormat = (typeof LOCALTS_IMPORT_FORMATS)[number];

export function localtsOrderAccounts(
  order: LocaltsOrder,
  format: LocaltsImportFormat,
): { payload: string[]; credentialType: AccountTypeCredentials } {
  if (
    order.status !== "PACKAGED" ||
    !["COMPLETE", "PARTIALLY_REFUNDED"].includes(order["order-status"]) ||
    !order.items?.length
  )
    throw ProviderApiError.new("empty");
  const credentialType = {
    cookies: AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
    credentials: AccountTypeCredentials.MICROSOFT_JAVA_CREDENTIALS,
    "refresh-token": AccountTypeCredentials.MICROSOFT_JAVA_REFRESH_TOKEN,
    "access-token": AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
  }[format];
  const payload = order.items.map((item) => {
    const content = item.content.trim();
    if (!content) throw ProviderApiError.new("response");
    if (format !== "cookies") return content;
    if (
      content.startsWith("[") ||
      content.includes("\t") ||
      content.includes("__Host-MSAAUTHP=")
    )
      return content;
    // Localts delivers the Microsoft cookie value rather than a cookie file.
    if (/[\s;]/u.test(content)) throw ProviderApiError.new("response");
    return stringifyJson([
      { domain: "login.live.com", name: "__Host-MSAAUTHP", value: content },
    ]);
  });
  return { payload, credentialType };
}
