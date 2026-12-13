import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Result, Schema, Record as Rec } from "effect";
import { Base64 } from "effect/encoding";
import { strFromU8, unzipSync } from "fflate";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import { splitAccountCredentialPayloads } from "@/lib/account-credential-payloads.ts";
import { parseRetryAfter } from "@/lib/altsmc.ts";
import {
  decodeProviderJson,
  ProviderApiError,
  providerResponseEffect,
  runProviderEffect,
  sentRequest,
  type ProviderFetch,
  withProviderHttp,
} from "@/lib/provider-request.ts";

// Contract: https://docs.nicealts.com (stock, balance, history, purchase and
// the cookie download).
const base = "https://app.nicealts.com";
export const NICEALTS_API_KEY_DOCS_URL =
  "https://docs.nicealts.com/api/api-key";
// The docs limit purchases to one per minute.
export const NICEALTS_PURCHASE_COOLDOWN_MS = 60_000;

export type NicealtsGroup = "hypixelUnbanned" | "donutSmp" | "banned";

export interface NicealtsProduct {
  id: string;
  group: NicealtsGroup;
  // Cookie products deliver a zip file through the download endpoint.
  cookie: boolean;
}

// The product IDs the docs list for API purchases, grouped like nicealts.com.
export const NICEALTS_PRODUCTS: readonly NicealtsProduct[] = [
  { id: "1", group: "hypixelUnbanned", cookie: false },
  { id: "2", group: "hypixelUnbanned", cookie: false },
  { id: "3", group: "hypixelUnbanned", cookie: false },
  { id: "9", group: "hypixelUnbanned", cookie: true },
  { id: "10", group: "hypixelUnbanned", cookie: true },
  { id: "11", group: "hypixelUnbanned", cookie: true },
  { id: "5", group: "donutSmp", cookie: false },
  { id: "4", group: "donutSmp", cookie: true },
  { id: "6", group: "banned", cookie: false },
];

export function nicealtsProduct(id: string): NicealtsProduct | undefined {
  return NICEALTS_PRODUCTS.find((product) => product.id === id);
}

const amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
const stockSchema = Schema.Struct({
  stock: Schema.Record(Schema.String, amount),
  prices: Schema.Record(Schema.String, amount),
});

export interface NicealtsOffer {
  product: NicealtsProduct;
  stock: number;
  price: number;
}

const balanceSchema = Schema.Struct({
  balance: amount,
  username: Schema.optional(Schema.String),
});

const historySchema = Schema.Struct({
  history: Schema.Array(
    Schema.Struct({
      purchase_id: Schema.String,
      product_id: Schema.Union([Schema.String, Schema.Finite]),
      timestamp: Schema.String,
      items: Schema.Array(Schema.String),
      refund_status: Schema.String.pipe(Schema.NullOr, Schema.optional),
    }),
  ),
});

export interface NicealtsPurchase {
  id: string;
  productId: string;
  timestamp: string;
  items: readonly string[];
  refunded: boolean;
}

const purchaseSchema = Schema.Struct({
  items: Schema.Array(Schema.String),
  order_id: Schema.String,
});

/** An HTTP error from Nicealts. The docs give each status one meaning. */
export class NicealtsApiError extends TaggedFailure<
  NicealtsApiError,
  { readonly brand: unique symbol }
>()("NicealtsApiError", {
  status: Schema.Finite,
  retryAfterSeconds: Schema.NullOr(Schema.Finite),
  message: Schema.String,
}) {}

function parse<T>(schema: Schema.ConstraintDecoder<T>, value: unknown) {
  return Schema.decodeUnknownEffect(schema, { errors: "all" })(value).pipe(
    Effect.mapError(() => ProviderApiError.new("response")),
  );
}

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

function request<T>(
  schema: Schema.ConstraintDecoder<T>,
  path: string,
  body?: Record<string, string>,
) {
  return Effect.gen(function* () {
    // The docs send the API key in the JSON body, never in the URL.
    const encoded =
      body === undefined ? undefined : yield* Effect.orDie(encodeJson(body));
    const response = yield* providerResponseEffect({
      url: `${base}${path}`,
      method: body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: encoded,
    });
    if (response.status === 401)
      return yield* ProviderApiError.new("authentication");
    if (response.status >= 500) return yield* ProviderApiError.new("response");
    if (response.status < 200 || response.status >= 300)
      return yield* NicealtsApiError.make({
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.retryAfter),
        message: `Nicealts request failed: ${response.status}`,
      });
    const json = yield* decodeProviderJson(response.body);
    return yield* parse(schema, json);
  });
}

function keyBody(key: string) {
  const apiKey = key.trim();
  return apiKey
    ? Effect.succeed({ api_key: apiKey })
    : Effect.fail(ProviderApiError.new("authentication"));
}

const offersEffect = Effect.map(
  request(stockSchema, "/public/stock"),
  (data): NicealtsOffer[] =>
    NICEALTS_PRODUCTS.flatMap((product) => {
      const stock = Rec.get(data.stock, product.id);
      const price = Rec.get(data.prices, product.id);
      return stock._tag === "Some" && price._tag === "Some"
        ? [{ product, stock: Math.floor(stock.value), price: price.value }]
        : [];
    }),
);

export const loadNicealtsOffers = withProviderHttp(offersEffect);

const balanceEffect = (key: string) =>
  Effect.flatMap(keyBody(key), (body) =>
    Effect.map(request(balanceSchema, "/api/balance", body), (data) => ({
      balance: data.balance,
      username: data.username ?? null,
    })),
  );

const historyEffect = (key: string) =>
  Effect.flatMap(keyBody(key), (body) =>
    Effect.map(request(historySchema, "/api/history", body), (data) =>
      data.history.map((entry): NicealtsPurchase => ({
        id: entry.purchase_id,
        productId: String(entry.product_id),
        timestamp: entry.timestamp,
        items: entry.items,
        refunded: !!entry.refund_status,
      })),
    ),
  );

export function fetchNicealtsAccount(
  key: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<{
  balance: number;
  username: string | null;
  offers: NicealtsOffer[];
  history: NicealtsPurchase[];
}> {
  return runProviderEffect(
    Effect.map(
      Effect.all([balanceEffect(key), offersEffect, historyEffect(key)], {
        concurrency: "unbounded",
      }),
      ([account, offers, history]) => ({ ...account, offers, history }),
    ),
    signal,
    fetcher,
  );
}

/**
 * Buys one account after checking that the reviewed price, stock and balance
 * still hold. The purchase request is never retried.
 */
export function purchaseNicealtsAccount(
  key: string,
  productId: string,
  expectedPrice: number,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<{ orderId: string; items: readonly string[] }> {
  return runProviderEffect(
    Effect.gen(function* () {
      const product = nicealtsProduct(productId);
      if (!product) return yield* ProviderApiError.new("rejected");
      const body = yield* keyBody(key);
      const [account, offers] = yield* Effect.all(
        [balanceEffect(key), offersEffect],
        { concurrency: "unbounded" },
      );
      const offer = offers.find((entry) => entry.product.id === productId);
      if (!offer || offer.stock < 1)
        return yield* ProviderApiError.new("empty");
      if (offer.price !== expectedPrice || account.balance < offer.price)
        return yield* ProviderApiError.new("priceChanged");
      return yield* sentRequest(
        Effect.gen(function* () {
          const result = yield* request(purchaseSchema, "/api/purchase", {
            ...body,
            product_id: productId,
          });
          // Cookie products deliver their accounts through the download
          // endpoint.
          if (
            !product.cookie &&
            (result.items.length === 0 ||
              result.items.some((item) => !item.trim()))
          )
            return yield* ProviderApiError.new("response");
          return { orderId: result.order_id, items: result.items };
        }),
      );
    }),
    signal,
    fetcher,
  );
}

// Bounds for untrusted cookie archives. fflate inflates each file into a
// buffer of its declared size, so checking those sizes bounds the memory.
const ARCHIVE_LIMITS = {
  files: 500,
  fileBytes: 1_000_000,
  totalBytes: 16_000_000,
};

function isMetadataPath(path: string) {
  const name = path.split("/").at(-1) ?? "";
  return path.startsWith("__MACOSX/") || name.startsWith(".");
}

/** Reads every cookie file in a zip archive, one or more accounts per file. */
export function nicealtsCookieFiles(archive: Uint8Array) {
  return Effect.gen(function* () {
    const seen = { files: 0, bytes: 0, tooLarge: false };
    const entries = yield* Effect.try({
      try: () =>
        unzipSync(archive, {
          filter: (file) => {
            if (file.name.endsWith("/") || isMetadataPath(file.name))
              return false;
            seen.files += 1;
            seen.bytes += file.originalSize;
            seen.tooLarge ||=
              seen.files > ARCHIVE_LIMITS.files ||
              file.originalSize > ARCHIVE_LIMITS.fileBytes ||
              seen.bytes > ARCHIVE_LIMITS.totalBytes;
            return !seen.tooLarge;
          },
        }),
      catch: () => ProviderApiError.new("response"),
    });
    if (seen.tooLarge) return yield* ProviderApiError.new("response");
    const payload = Rec.values(entries).flatMap((bytes) =>
      splitAccountCredentialPayloads(
        strFromU8(bytes),
        AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
      ),
    );
    if (payload.length === 0) return yield* ProviderApiError.new("empty");
    return payload;
  });
}

/**
 * Downloads the zip file of a cookie order and returns one cookie payload per
 * account. The docs send the API key in the query for this endpoint only.
 */
export function downloadNicealtsCookies(
  key: string,
  orderId: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<string[]> {
  return runProviderEffect(
    Effect.gen(function* () {
      const { api_key } = yield* keyBody(key);
      const query = new URLSearchParams({ api_key, order_id: orderId });
      const response = yield* providerResponseEffect({
        url: `${base}/api/download-file?${query.toString()}`,
        method: "GET",
        responseType: "base64",
      });
      if (response.status === 401)
        return yield* ProviderApiError.new("authentication");
      if (response.status >= 500)
        return yield* ProviderApiError.new("response");
      if (response.status < 200 || response.status >= 300)
        return yield* NicealtsApiError.make({
          status: response.status,
          retryAfterSeconds: parseRetryAfter(response.retryAfter),
          message: `Nicealts request failed: ${response.status}`,
        });
      const archive = Base64.decode(response.body);
      if (Result.isFailure(archive))
        return yield* ProviderApiError.new("response");
      return yield* nicealtsCookieFiles(archive.success);
    }),
    signal,
    fetcher,
  );
}

export const NICEALTS_IMPORT_FORMATS = [
  "access-token",
  "refresh-token",
  "credentials",
  "cookies",
] as const;
export type NicealtsImportFormat = (typeof NICEALTS_IMPORT_FORMATS)[number];

const JWT = /^[\w-]+\.[\w-]+\.[\w-]*$/u;

/**
 * The docs do not name the delivery format. Token products deliver JWTs, so
 * those preselect Minecraft access tokens. Anything else needs a choice.
 */
export function guessNicealtsFormat(
  items: readonly string[],
): NicealtsImportFormat | null {
  return items.length > 0 && items.every((item) => JWT.test(item.trim()))
    ? "access-token"
    : null;
}

export function nicealtsAccounts(
  items: readonly string[],
  format: NicealtsImportFormat,
): { payload: string[]; credentialType: AccountTypeCredentials } {
  const payload = items.map((item) => item.trim());
  if (payload.length === 0 || payload.some((item) => !item))
    throw ProviderApiError.new("empty");
  return {
    payload,
    credentialType: {
      "access-token": AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
      "refresh-token": AccountTypeCredentials.MICROSOFT_JAVA_REFRESH_TOKEN,
      credentials: AccountTypeCredentials.MICROSOFT_JAVA_CREDENTIALS,
      cookies: AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
    }[format],
  };
}
