import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Number as Num, Option, Schema } from "effect";
import {
  decodeProviderJson,
  ProviderApiError,
  providerResponseEffect,
  runProviderEffect,
  type ProviderFetch,
} from "@/lib/provider-request.ts";
import type { ProviderResponse } from "@/lib/provider-request-policy.ts";

// Contract: https://altsmc.com/v1/openapi.json
const base = "https://altsmc.com/v1";

// Purchases with this code count toward the SoulFire partner account.
export const ALTSMC_REFERRAL_CODE = "SOULFIRE";
export const ALTSMC_API_KEYS_URL = "https://altsmc.com/profile?tab=api-keys";
export const ALTSMC_TOP_UP_URL = "https://altsmc.com/topup";
export const ALTSMC_SECURE_URL = "https://altsmc.com/secure";

const id = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[\w-]{1,128}$/u)),
);
const count = Schema.Finite.check(Schema.isInt()).check(
  Schema.isGreaterThanOrEqualTo(0),
);
const minor = Schema.Finite.check(Schema.isInt());
const currency = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Z]{3}$/u)),
);
const scale = Schema.Finite.check(Schema.isInt())
  .check(Schema.isGreaterThanOrEqualTo(0))
  .check(Schema.isLessThanOrEqualTo(4));
const optionalText = Schema.String.pipe(Schema.NullOr, Schema.optional);

const meSchema = Schema.Struct({
  display_name: Schema.String,
  balance: Schema.Struct({ amount_minor: minor, currency, scale }),
});
export type AltsmcMe = (typeof meSchema)["Type"];

const productSchema = Schema.Struct({
  product_id: id,
  name: Schema.String,
  available_quantity: count,
  purchasable: Schema.Boolean,
  min_quantity: count.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  max_quantity: count.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  cooldown_until: optionalText,
  price: Schema.Struct({
    unit_amount_minor: count,
    currency,
    scale,
    bulk_tiers: Schema.Struct({
      min_quantity: count,
      discount_percent: Schema.Finite,
      unit_amount_minor: count,
    }).pipe(Schema.Array, Schema.optional),
  }),
  warranty: Schema.Struct({ normal_days: Schema.optional(count) }).pipe(
    Schema.NullOr,
    Schema.optional,
  ),
});
export type AltsmcProduct = (typeof productSchema)["Type"];

const quoteSchema = Schema.Struct({
  quote_id: id,
  expires_at: Schema.String,
  product_id: id,
  quantity: count,
  currency,
  scale,
  unit_amount_minor: count,
  subtotal_minor: count,
  discounts: Schema.Array(
    Schema.Struct({ type: Schema.String, amount_minor: count }),
  ),
  total_minor: count,
  balance_after_minor: minor,
  // accepted means the SoulFire referral code applies to this quote.
  attribution: Schema.Struct({ status: Schema.String }).pipe(
    Schema.NullOr,
    Schema.optional,
  ),
});
export type AltsmcQuote = (typeof quoteSchema)["Type"];

/** A quote and how long it holds after it arrived, by the server clock. */
export type ReceivedAltsmcQuote = AltsmcQuote & { readonly holdsForMs: number };

// AltsMC documents 60-second quotes.
const QUOTE_LIFETIME_MS = 60_000;

/**
 * Reads the quote lifetime against the server clock, so a wrong local clock
 * cannot shorten or stretch it. Without a usable Date header the documented
 * lifetime applies.
 */
export function altsmcQuoteLifetime(
  expiresAt: string,
  serverDate: string | undefined,
): number {
  const expires = Date.parse(expiresAt);
  const now = serverDate === undefined ? Number.NaN : Date.parse(serverDate);
  if (Number.isNaN(expires) || Number.isNaN(now)) return QUOTE_LIFETIME_MS;
  // Date has whole-second precision, so the quote may hold up to a second
  // less than this.
  return Num.clamp(expires - now, {
    minimum: 0,
    maximum: 5 * QUOTE_LIFETIME_MS,
  });
}

const placedOrderSchema = Schema.Struct({
  order_id: id,
  status: Schema.String,
  client_reference: Schema.String,
  retry_after_seconds: count.pipe(Schema.NullOr, Schema.optional),
});
export type AltsmcPlacedOrder = (typeof placedOrderSchema)["Type"];

export const ALTSMC_ORDER_STATUSES = [
  "processing",
  "completed",
  "partially_refunded",
  "refunded",
  "failed",
] as const;
const orderSchema = Schema.Struct({
  order_id: id,
  client_reference: optionalText,
  status: Schema.Literals(ALTSMC_ORDER_STATUSES),
  product_id: Schema.String,
  requested_quantity: count,
  delivered_quantity: count,
  refunded_quantity: count,
  currency,
  scale,
  charged_minor: count,
  refunded_minor: count,
  created_at: Schema.String,
  warranty_expires_at: optionalText,
  order_url: optionalText,
  retry_after_seconds: count.pipe(Schema.NullOr, Schema.optional),
});
export type AltsmcOrder = (typeof orderSchema)["Type"];

const ordersSchema = Schema.Struct({
  orders: Schema.Array(orderSchema),
  next_cursor: optionalText,
});

const deliveryItemSchema = Schema.Struct({
  item_id: id,
  username: optionalText,
  format: Schema.String,
  login: Schema.Struct({ email: Schema.String, password: optionalText }),
  recovery: Schema.Struct({ code: Schema.String, email: optionalText }).pipe(
    Schema.NullOr,
    Schema.optional,
  ),
  two_factor: Schema.Struct({
    required: Schema.Boolean,
    method: optionalText,
    totp_url: optionalText,
  }).pipe(Schema.NullOr, Schema.optional),
  import: Schema.Struct({
    requires_user_action: Schema.Boolean,
    next_step: optionalText,
  }),
});
export type AltsmcDeliveryItem = (typeof deliveryItemSchema)["Type"];

const deliverySchema = Schema.Struct({
  order_id: id,
  // AltsMC documents "ready". Anything else means the bundles may be partial.
  status: Schema.String,
  items: Schema.Array(deliveryItemSchema),
  next_cursor: optionalText,
});

const errorEnvelope = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    request_id: Schema.optional(Schema.String),
  }),
});

/** An error that AltsMC reported in its documented error envelope. */
export class AltsmcApiError extends TaggedFailure<
  AltsmcApiError,
  { readonly brand: unique symbol }
>()("AltsmcApiError", {
  code: Schema.String,
  status: Schema.Finite,
  requestId: Schema.NullOr(Schema.String),
  retryAfterSeconds: Schema.NullOr(Schema.Finite),
  message: Schema.String,
}) {}

/** Reads Retry-After as seconds or as an HTTP date. */
export function parseRetryAfter(
  value: string | undefined,
  now = Date.now(),
): number | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (/^\d+$/u.test(trimmed)) return Number(trimmed);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

function parse<T>(schema: Schema.ConstraintDecoder<T>, value: unknown) {
  return Schema.decodeUnknownEffect(schema, { errors: "all" })(value).pipe(
    Effect.mapError(() => ProviderApiError.new("response")),
  );
}

function failure(response: ProviderResponse) {
  return Effect.gen(function* () {
    const envelope = yield* decodeProviderJson(response.body).pipe(
      Effect.flatMap((json) => parse(errorEnvelope, json)),
      Effect.option,
    );
    if (Option.isSome(envelope)) {
      const { code, request_id } = envelope.value.error;
      return yield* AltsmcApiError.make({
        code,
        status: response.status,
        requestId: request_id ?? null,
        retryAfterSeconds: parseRetryAfter(response.retryAfter),
        message: `AltsMC request failed: ${code}`,
      });
    }
    if (response.status === 401 || response.status === 403)
      return yield* ProviderApiError.new("authentication");
    if (response.status >= 500) return yield* ProviderApiError.new("response");
    return yield* ProviderApiError.new("rejected");
  });
}

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

function request<T>(
  schema: Schema.ConstraintDecoder<T>,
  path: string,
  key: string,
  options: { body?: unknown; idempotencyKey?: string } = {},
) {
  return Effect.map(
    requestWithDate(schema, path, key, options),
    ({ data }) => data,
  );
}

function requestWithDate<T>(
  schema: Schema.ConstraintDecoder<T>,
  path: string,
  key: string,
  options: { body?: unknown; idempotencyKey?: string },
) {
  return Effect.gen(function* () {
    const apiKey = key.trim();
    if (!apiKey) return yield* ProviderApiError.new("authentication");
    const post = options.body !== undefined;
    // A plain JSON body always encodes, so a failure is a defect.
    const body = post
      ? yield* Effect.orDie(encodeJson(options.body))
      : undefined;
    const response = yield* providerResponseEffect({
      url: `${base}${path}`,
      method: post ? "POST" : "GET",
      headers: {
        "X-API-Key": apiKey,
        Accept: "application/json",
        ...(post && { "Content-Type": "application/json" }),
        ...(options.idempotencyKey !== undefined && {
          "Idempotency-Key": options.idempotencyKey,
        }),
      },
      body,
    });
    if (response.status < 200 || response.status >= 300)
      return yield* failure(response);
    const json = yield* decodeProviderJson(response.body);
    const { data } = yield* parse(Schema.Struct({ data: schema }), json);
    return { data, date: response.date };
  });
}

function orderPath(orderId: string) {
  if (!Schema.is(id)(orderId)) throw ProviderApiError.new("rejected");
  return `/orders/${orderId}`;
}

export function fetchAltsmcAccount(
  key: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<{
  me: AltsmcMe;
  products: readonly AltsmcProduct[];
  orders: readonly AltsmcOrder[];
}> {
  return runProviderEffect(
    Effect.all(
      {
        me: request(meSchema, "/me", key),
        products: Effect.map(
          request(
            Schema.Struct({ products: Schema.Array(productSchema) }),
            "/products",
            key,
          ),
          (data) => data.products,
        ),
        orders: Effect.map(
          request(ordersSchema, "/orders?limit=20", key),
          (data) => data.orders,
        ),
      },
      { concurrency: "unbounded" },
    ),
    signal,
    fetcher,
  );
}

/** Indicative unit price for a quantity. Only a quote is binding. */
export function altsmcUnitPrice(
  product: AltsmcProduct,
  quantity: number,
): number {
  const tier = (product.price.bulk_tiers ?? [])
    .filter((entry) => entry.min_quantity <= quantity)
    .toSorted((a, b) => b.min_quantity - a.min_quantity)[0];
  return tier?.unit_amount_minor ?? product.price.unit_amount_minor;
}

export function altsmcMaxQuantity(product: AltsmcProduct): number {
  return Math.min(product.max_quantity, product.available_quantity);
}

export function isAltsmcQuantityValid(
  product: AltsmcProduct,
  quantity: number,
): boolean {
  return (
    Number.isInteger(quantity) &&
    quantity >= product.min_quantity &&
    quantity <= altsmcMaxQuantity(product)
  );
}

export function createAltsmcQuote(
  key: string,
  product: AltsmcProduct,
  quantity: number,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<ReceivedAltsmcQuote> {
  return runProviderEffect(
    Effect.gen(function* () {
      if (!isAltsmcQuantityValid(product, quantity))
        return yield* ProviderApiError.new("limit");
      const { data: quote, date } = yield* requestWithDate(
        quoteSchema,
        "/quotes",
        key,
        {
          body: {
            product_id: product.product_id,
            quantity,
            referral_code: ALTSMC_REFERRAL_CODE,
            coupon_code: null,
          },
        },
      );
      if (
        quote.product_id !== product.product_id ||
        quote.quantity !== quantity
      )
        return yield* ProviderApiError.new("response");
      return {
        ...quote,
        holdsForMs: altsmcQuoteLifetime(quote.expires_at, date),
      };
    }),
    signal,
    fetcher,
  );
}

/**
 * One confirmed payment. Retrying it sends the same idempotency key and body,
 * so AltsMC returns the original order instead of charging again.
 */
export interface AltsmcPurchaseAttempt {
  quoteId: string;
  expectedTotalMinor: number;
  clientReference: string;
  idempotencyKey: string;
}

export function newAltsmcPurchaseAttempt(
  quote: AltsmcQuote,
  uuid: () => string = () => crypto.randomUUID(),
): AltsmcPurchaseAttempt {
  return {
    quoteId: quote.quote_id,
    expectedTotalMinor: quote.total_minor,
    clientReference: `soulfire-${uuid()}`,
    idempotencyKey: uuid(),
  };
}

export function placeAltsmcOrder(
  key: string,
  attempt: AltsmcPurchaseAttempt,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<AltsmcPlacedOrder> {
  return runProviderEffect(
    Effect.gen(function* () {
      const placed = yield* request(placedOrderSchema, "/orders", key, {
        idempotencyKey: attempt.idempotencyKey,
        body: {
          quote_id: attempt.quoteId,
          expected_total_minor: attempt.expectedTotalMinor,
          client_reference: attempt.clientReference,
        },
      });
      if (placed.client_reference !== attempt.clientReference)
        return yield* ProviderApiError.new("response");
      return placed;
    }),
    signal,
    fetcher,
  );
}

/**
 * Whether an order request may have reached AltsMC. Only a retry with the
 * same attempt, or an order lookup, can settle it.
 */
export function isAltsmcOrderUncertain(cause: unknown): boolean {
  if (Schema.is(AltsmcApiError)(cause))
    return cause.status >= 500 || cause.code === "IDEMPOTENCY_CONFLICT";
  return (
    !Schema.is(ProviderApiError)(cause) ||
    cause.reason === "network" ||
    cause.reason === "response"
  );
}

/** Whether the same attempt can be sent again, because no order exists. */
export function isAltsmcAttemptRetryable(cause: unknown): boolean {
  return Schema.is(AltsmcApiError)(cause) && cause.code === "RATE_LIMITED";
}

export function fetchAltsmcOrder(
  key: string,
  orderId: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<AltsmcOrder> {
  return runProviderEffect(
    Effect.gen(function* () {
      const path = yield* Effect.try({
        try: () => orderPath(orderId),
        catch: () => ProviderApiError.new("rejected"),
      });
      const order = yield* request(orderSchema, path, key);
      if (order.order_id !== orderId)
        return yield* ProviderApiError.new("response");
      return order;
    }),
    signal,
    fetcher,
  );
}

/** Finds the order that a purchase attempt created, if AltsMC has one. */
export function findAltsmcOrder(
  key: string,
  clientReference: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<AltsmcOrder | null> {
  return runProviderEffect(
    Effect.gen(function* () {
      const query = new URLSearchParams({
        client_reference: clientReference,
      });
      const { orders } = yield* request(ordersSchema, `/orders?${query}`, key);
      return (
        orders.find((order) => order.client_reference === clientReference) ??
        null
      );
    }),
    signal,
    fetcher,
  );
}

const MAX_DELIVERY_PAGES = 20;

export function fetchAltsmcDelivery(
  key: string,
  orderId: string,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<AltsmcDeliveryItem[] | null> {
  return runProviderEffect(
    Effect.gen(function* () {
      const path = yield* Effect.try({
        try: () => `${orderPath(orderId)}/delivery`,
        catch: () => ProviderApiError.new("rejected"),
      });
      const items: AltsmcDeliveryItem[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_DELIVERY_PAGES; page++) {
        const query = new URLSearchParams({ limit: "100" });
        if (cursor !== null) query.set("cursor", cursor);
        const delivery = yield* request(
          deliverySchema,
          `${path}?${query}`,
          key,
        );
        if (delivery.order_id !== orderId)
          return yield* ProviderApiError.new("response");
        // Not ready yet. The caller checks again later.
        if (delivery.status !== "ready") return null;
        items.push(...delivery.items);
        cursor = delivery.next_cursor ?? null;
        if (cursor === null) return items;
      }
      return yield* ProviderApiError.new("response");
    }),
    signal,
    fetcher,
  );
}

/** Plain text copy of delivered bundles, so users can keep them. */
export function formatAltsmcDelivery(
  items: readonly AltsmcDeliveryItem[],
): string {
  return items
    .map((item) =>
      [
        item.username && `Username: ${item.username}`,
        `Email: ${item.login.email}`,
        item.login.password && `Password: ${item.login.password}`,
        item.recovery && `Recovery code: ${item.recovery.code}`,
        item.recovery?.email && `Recovery email: ${item.recovery.email}`,
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}

// AltsMC links its own pages and mctotps.com, its security code inbox.
const LINK_HOSTS = new Set(["altsmc.com", "mctotps.com"]);

/** Accepts only https links to hosts that AltsMC documents. */
export function altsmcLink(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && LINK_HOSTS.has(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}
