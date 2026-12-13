import { Effect, Schema } from "effect";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import {
  ProviderApiError,
  providerJsonEffect,
  runProviderEffect,
  sentRequest,
  type ProviderFetch,
} from "@/lib/provider-request.ts";

// Contract: https://fernan.club/api (authenticated documentation).
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const base = "https://api.fernan.club/api/v1";
const stockSchema = Schema.Struct({
  product_id: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThan(0),
  ),
  product_name: Schema.String,
  category: Schema.String,
  count: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThanOrEqualTo(0),
  ),
  price: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
    Schema.isFinite(),
  ),
  purchase_limit: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThanOrEqualTo(0),
  ),
});
const cooldownSchema = Schema.Struct({
  product_id: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThan(0),
  ),
  remaining_allowed: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThanOrEqualTo(0),
  ),
  on_cooldown: Schema.Boolean,
});
const itemSchema = Schema.Struct({
  data: Schema.String,
  access_token: Schema.String.pipe(Schema.NullOr, Schema.optional),
});
const purchaseSchema = Schema.Struct({
  purchase_id: Schema.String.check(Schema.isUUID()),
  products: itemSchema.pipe(Schema.Array, Schema.mutable),
  total_cost: Schema.optional(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  balance_after: Schema.optional(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
});
export type FernanProduct = (typeof stockSchema)["Type"];
export type FernanCooldown = (typeof cooldownSchema)["Type"];
export type FernanPurchase = (typeof purchaseSchema)["Type"];
export const FERNAN_IMPORT_FORMATS = [
  "access-token",
  "cookies",
  "credentials",
] as const;
export type FernanImportFormat = (typeof FERNAN_IMPORT_FORMATS)[number];
export interface FernanAccount {
  balance: number;
  stock: FernanProduct[];
  cooldowns: FernanCooldown[];
  purchases: { purchase_id: string; product_name: string }[];
}

function parse<T>(schema: Schema.ConstraintDecoder<T>, data: unknown) {
  return Schema.decodeUnknownEffect(schema, { errors: "all" })(data).pipe(
    Effect.mapError(() => ProviderApiError.new("response")),
  );
}

function request(path: string, key: string, body?: Record<string, unknown>) {
  return Effect.gen(function* () {
    if (!key.trim()) return yield* ProviderApiError.new("authentication");
    // A plain JSON body always encodes, so a failure is a defect.
    const encoded = body ? yield* Effect.orDie(encodeJson(body)) : undefined;
    const response = yield* providerJsonEffect({
      url: `${base}${path}`,
      method: body ? "POST" : "GET",
      headers: {
        "X-API-Key": key.trim(),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(encoded === undefined ? {} : { body: encoded }),
    });
    const result = yield* parse(
      Schema.Struct({ success: Schema.Boolean, data: Schema.Unknown }),
      response,
    );
    if (!result.success) return yield* ProviderApiError.new("rejected");
    return result.data;
  });
}

function accountEffect(key: string) {
  return Effect.gen(function* () {
    const [user, stock, cooldowns, history] = yield* Effect.all(
      [
        request("/user/me", key),
        request("/store/stock", key),
        request("/store/cooldown", key),
        request("/store/purchases?limit=20&offset=0", key),
      ],
      { concurrency: "unbounded" },
    );
    return {
      balance: (yield* parse(
        Schema.Struct({
          balance: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
            Schema.isFinite(),
          ),
        }),
        user,
      )).balance,
      stock: (yield* parse(
        Schema.Struct({
          stock: stockSchema.pipe(Schema.Array, Schema.mutable),
        }),
        stock,
      )).stock,
      cooldowns: (yield* parse(
        Schema.Struct({
          cooldowns: cooldownSchema.pipe(Schema.Array, Schema.mutable),
        }),
        cooldowns,
      )).cooldowns,
      purchases: (yield* parse(
        Schema.Struct({
          purchases: Schema.Struct({
            purchase_id: Schema.String.check(Schema.isUUID()),
            product_name: Schema.String,
          }).pipe(Schema.Array, Schema.mutable),
        }),
        history,
      )).purchases,
    };
  });
}

export function fetchFernanAccount(
  key: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<FernanAccount> {
  return runProviderEffect(accountEffect(key), signal, fetcher);
}

export function fernanPurchaseLimit(
  product: FernanProduct,
  cooldowns: FernanCooldown[],
): number {
  const cooldown = cooldowns.find(
    (entry) => entry.product_id === product.product_id,
  );
  if (!cooldown || cooldown.on_cooldown) return 0;
  return Math.min(
    100,
    product.count,
    product.purchase_limit,
    cooldown.remaining_allowed,
  );
}

export function purchaseFernanAccounts(
  key: string,
  product: FernanProduct,
  amount: number,
  maximumCost: number,
  referral: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<FernanPurchase> {
  return runProviderEffect(
    Effect.gen(function* () {
      if (
        !Number.isInteger(amount) ||
        amount < 1 ||
        amount > 100 ||
        (referral && !/^[a-zA-Z\d]{3,16}$/u.test(referral))
      )
        return yield* ProviderApiError.new("response");
      const current = yield* accountEffect(key);
      const updated = current.stock.find(
        (entry) => entry.product_id === product.product_id,
      );
      if (!updated || amount > fernanPurchaseLimit(updated, current.cooldowns))
        return yield* ProviderApiError.new("empty");
      if (
        updated.price * amount !== maximumCost ||
        current.balance < maximumCost
      )
        return yield* ProviderApiError.new("priceChanged");
      return yield* sentRequest(
        request("/store/purchase", key, {
          product_id: product.product_id,
          amount,
          ...(referral ? { referral_code: referral } : {}),
        }).pipe(Effect.flatMap((response) => parse(purchaseSchema, response))),
      );
    }),
    signal,
    fetcher,
  );
}

export function fetchFernanPurchase(
  key: string,
  id: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<FernanPurchase> {
  return runProviderEffect(
    Effect.gen(function* () {
      const parsedId = yield* parse(Schema.String.check(Schema.isUUID()), id);
      const response = yield* request(`/store/purchases/${parsedId}`, key);
      const purchase = (yield* parse(
        Schema.Struct({ purchase: purchaseSchema }),
        response,
      )).purchase;
      if (purchase.purchase_id !== parsedId)
        return yield* ProviderApiError.new("response");
      return purchase;
    }),
    signal,
    fetcher,
  );
}

export function fernanPurchaseAccounts(
  purchase: FernanPurchase,
  format: FernanImportFormat,
): { payload: string[]; credentialType: AccountTypeCredentials } {
  if (purchase.products.length === 0) throw ProviderApiError.new("empty");
  const credentialType = {
    "access-token": AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
    cookies: AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
    credentials: AccountTypeCredentials.MICROSOFT_JAVA_CREDENTIALS,
  }[format];
  const payload = purchase.products.map((item) => {
    if (format === "access-token") {
      if (!item.access_token?.trim()) throw ProviderApiError.new("response");
      return item.access_token;
    }
    try {
      const value = new TextDecoder("utf-8", { fatal: true })
        .decode(
          Uint8Array.from(
            atob(item.data),
            (character) => character.codePointAt(0) ?? 0,
          ),
        )
        .trim();
      if (!value) throw new Error("Empty delivery");
      return value;
    } catch {
      throw ProviderApiError.new("response");
    }
  });
  return { payload, credentialType };
}
