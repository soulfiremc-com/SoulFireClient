import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Result, Schema, SchemaGetter, SchemaIssue } from "effect";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import { parseNormalProxy, parseURIProxy } from "@/lib/proxy-format.ts";
import { getProxyKey } from "@/lib/proxy-selection.ts";
import {
  decodeProviderJson,
  ProviderApiError,
  providerJsonEffect,
  providerResponseEffect,
  providerTextEffect,
  sentRequest,
} from "@/lib/provider-request.ts";
import type { ProxyProviderId } from "@/lib/resource-providers.ts";

import type { ProfileProxy } from "@/lib/types.ts";

export interface ProviderConnection {
  apiKey: string;
  username: string;
  password: string;
  resourceId: string;
  sign: string;
  product: string;
  mode: string;
  limit: number;
  country: string;
  protocol: ProxyProto_Type.HTTP | ProxyProto_Type.SOCKS5;
}

export type ConnectionField =
  | "apiKey"
  | "username"
  | "password"
  | "resourceId"
  | "sign"
  | "limit"
  | "country";
export const CONNECTION_FIELDS: Record<ProxyProviderId, ConnectionField[]> = {
  webshare: ["apiKey", "limit"],
  "proxy-seller": ["apiKey"],
  proxyscrape: ["apiKey", "resourceId", "limit"],
  iproyal: ["apiKey", "resourceId"],
  decodo: ["username", "password", "limit", "country"],
  oxylabs: ["username", "password", "resourceId"],
  thordata: ["apiKey", "sign"],
};

export const MAX_PROVIDER_PROXIES = 10_000;

// Backbone connections always go to this host with the proxy's username and
// password. https://apidocs.webshare.io/proxy-connection
const WEBSHARE_BACKBONE_HOST = "p.webshare.io";
const WEBSHARE_BACKBONE_PORTS = {
  [ProxyProto_Type.HTTP]: 80,
  [ProxyProto_Type.SOCKS5]: 1080,
};

/** Webshare refused direct mode. Residential plans only work in backbone mode. */
export class WebshareDirectModeError extends TaggedFailure<
  WebshareDirectModeError,
  { readonly brand: unique symbol }
>()("WebshareDirectModeError", { message: Schema.String }) {}
const port = Schema.Unknown.pipe(
  Schema.decodeTo(Schema.Finite, {
    decode: SchemaGetter.transformEffect((value) =>
      Effect.try({
        try: () => Number(value),
        catch: () =>
          new SchemaIssue.InvalidValue({ message: "Invalid number" }),
      }),
    ),
    encode: SchemaGetter.passthrough(),
  }),
)
  .check(Schema.isInt())
  .check(Schema.isGreaterThanOrEqualTo(1))
  .check(Schema.isLessThanOrEqualTo(65_535));
const host = Schema.String.check(Schema.isMinLength(1)).check(
  Schema.makeFilter((value) => !/[\s/@?#]/u.test(value)),
);
const optionalCredential = Schema.String.pipe(Schema.NullOr, Schema.optional);

function parse<T>(schema: Schema.ConstraintDecoder<T>, value: unknown) {
  return Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError(() => ProviderApiError.new("response")),
  );
}

function proxy(
  ip: string,
  proxyPort: number,
  protocol: ProviderConnection["protocol"],
  username?: string | null,
  password?: string | null,
) {
  return Effect.gen(function* () {
    const address = yield* parse(host, ip);
    const formatted =
      address.includes(":") && !address.startsWith("[")
        ? `[${address}]`
        : address;
    return {
      type: protocol,
      address: `inet://${formatted}:${yield* parse(port, proxyPort)}`,
      username: username || undefined,
      password: password ?? undefined,
    };
  });
}

function required(value: string) {
  return value.trim()
    ? Effect.succeed(value.trim())
    : Effect.fail(ProviderApiError.new("authentication"));
}
function resource(value: string) {
  return /^[\w-]+$/u.test(value)
    ? Effect.succeed(value)
    : Effect.fail(ProviderApiError.new("response"));
}
function sellerBase(key: string) {
  return required(key).pipe(
    Effect.flatMap(resource),
    Effect.map((id) => `https://proxy-seller.com/personal/api/v2/${id}`),
  );
}

const sellerResponse = Schema.Struct({
  status: Schema.String,
  data: Schema.Unknown,
});
function sellerData(value: unknown) {
  return Effect.gen(function* () {
    const result = yield* parse(sellerResponse, value);
    if (result.status !== "success")
      return yield* ProviderApiError.new("rejected");
    return result.data;
  });
}

function textProxies(text: string) {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  return Effect.forEach(
    lines,
    (line) => {
      const parsed = parseURIProxy(line);
      return Result.isSuccess(parsed)
        ? Effect.succeed(parsed.success)
        : Effect.fail(ProviderApiError.new("response"));
    },
    { concurrency: 1 },
  );
}

export function newProviderProxies(
  proxies: ProfileProxy[],
  existing: ProfileProxy[] = [],
): ProfileProxy[] {
  const seen = new Set(
    existing.map((existingProxy) => getProxyKey(existingProxy)),
  );
  return proxies.filter((entry) => {
    const key = getProxyKey(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const json = (
  url: string,
  headers: Record<string, string>,
  method: "GET" | "POST" = "GET",
) => providerJsonEffect({ url, headers, method });

export function loadProviderProxies(
  id: ProxyProviderId,
  values: ProviderConnection,
) {
  return Effect.gen(function* () {
    if (
      !Number.isInteger(values.limit) ||
      values.limit < 1 ||
      values.limit > MAX_PROVIDER_PROXIES
    )
      return yield* ProviderApiError.new("limit");
    let proxies: ProfileProxy[];
    switch (id) {
      case "webshare": {
        if (values.mode !== "direct" && values.mode !== "backbone")
          return yield* ProviderApiError.new("response");
        const results: ProfileProxy[] = [];
        const visited = new Set<string>();
        let next: string | null =
          `https://proxy.webshare.io/api/v2/proxy/list/?mode=${values.mode}&page=1&page_size=${Math.min(100, values.limit)}`;
        while (next && results.length < values.limit) {
          const pageUrl: string = next;
          const target: URL = yield* Effect.try({
            try: () => new URL(pageUrl),
            catch: () => ProviderApiError.new("response"),
          });
          if (
            target.origin !== "https://proxy.webshare.io" ||
            target.pathname !== "/api/v2/proxy/list/" ||
            target.username ||
            target.password ||
            visited.has(target.href)
          )
            return yield* ProviderApiError.new("response");
          visited.add(target.href);
          const response = yield* providerResponseEffect({
            url: target.href,
            method: "GET",
            headers: {
              Authorization: `Token ${yield* required(values.apiKey)}`,
            },
          });
          if (response.status === 400 && values.mode === "direct")
            return yield* WebshareDirectModeError.make({
              message: "Webshare rejected direct mode",
            });
          if (response.status === 401 || response.status === 403)
            return yield* ProviderApiError.new("authentication");
          if (response.status < 200 || response.status >= 300)
            return yield* ProviderApiError.new(
              response.status >= 500 ? "response" : "rejected",
            );
          const pageResponse = yield* decodeProviderJson(response.body);
          const page = yield* parse(
            Schema.Struct({
              next: Schema.NullOr(Schema.String),
              results: Schema.Struct({
                proxy_address: Schema.NullOr(host),
                port,
                username: Schema.String,
                password: Schema.String,
                valid: Schema.Boolean,
              }).pipe(Schema.Array, Schema.mutable),
            }),
            pageResponse,
          );
          // A capped page count also bounds empty or invalid-result pagination.
          if (visited.size > 100) return yield* ProviderApiError.new("limit");
          for (const entry of page.results) {
            // Backbone plans may return a null address and an IP authorization port.
            if (values.mode === "backbone") {
              const endpoint = yield* proxy(
                WEBSHARE_BACKBONE_HOST,
                WEBSHARE_BACKBONE_PORTS[values.protocol],
                values.protocol,
                entry.username,
                entry.password,
              );
              results.push(endpoint);
            } else if (entry.valid && entry.proxy_address !== null) {
              const endpoint = yield* proxy(
                entry.proxy_address,
                entry.port,
                values.protocol,
                entry.username,
                entry.password,
              );
              results.push(endpoint);
            }
          }
          next = page.next;
        }
        proxies = results.slice(0, values.limit);
        break;
      }
      case "proxy-seller": {
        if (!["ipv4", "ipv6", "isp"].includes(values.product))
          return yield* ProviderApiError.new("response");
        const filter = values.resourceId
          ? `?orderId=${encodeURIComponent(values.resourceId)}`
          : "";
        const listResponse = yield* json(
          `${yield* sellerBase(values.apiKey)}/proxy/list/${values.product}${filter}`,
          {},
        );
        const items = yield* sellerData(listResponse);
        const data = yield* parse(
          Schema.Struct({
            items: Schema.Struct({
              ip: host,
              port_socks: port,
              port_http: port,
              login: optionalCredential,
              password: optionalCredential,
            }).pipe(Schema.Array, Schema.mutable),
          }),
          items,
        );
        proxies = yield* Effect.forEach(
          data.items,
          (entry) =>
            proxy(
              entry.ip,
              values.protocol === ProxyProto_Type.SOCKS5
                ? entry.port_socks
                : entry.port_http,
              values.protocol,
              entry.login,
              entry.password,
            ),
          { concurrency: 1 },
        );
        break;
      }
      case "proxyscrape": {
        if (
          !["datacenter_shared", "datacenter_dedicated"].includes(
            values.product,
          )
        )
          return yield* ProviderApiError.new("response");
        const query = new URLSearchParams({
          protocol:
            values.protocol === ProxyProto_Type.SOCKS5 ? "socks" : "http",
          format: "credentials",
          credential_format: "3",
          type: "displayproxies",
          limit: String(values.limit),
        });
        const proxyText = yield* providerTextEffect({
          url: `https://api.proxyscrape.com/v4/account/${yield* resource(values.resourceId)}/${values.product}/proxy-list?${query}`,
          method: "GET",
          headers: { "api-token": yield* required(values.apiKey) },
        });
        proxies = yield* textProxies(proxyText);
        break;
      }
      case "iproyal": {
        if (!/^\d+$/u.test(values.resourceId))
          return yield* ProviderApiError.new("response");
        const orderResponse = yield* json(
          `https://apid.iproyal.com/v1/reseller/orders/${values.resourceId}`,
          { "X-Access-Token": yield* required(values.apiKey) },
        );
        const data = yield* parse(
          Schema.Struct({
            proxy_data: Schema.Struct({
              ports: Schema.Struct({ socks5: port, "http|https": port }),
              proxies: Schema.Union([
                Schema.String,
                Schema.Struct({
                  ip: host,
                  username: Schema.String,
                  password: Schema.String,
                }),
              ]).pipe(Schema.Array, Schema.mutable),
            }),
          }),
          orderResponse,
        );
        const proxyPort =
          values.protocol === ProxyProto_Type.SOCKS5
            ? data.proxy_data.ports.socks5
            : data.proxy_data.ports["http|https"];
        proxies = yield* Effect.forEach(
          data.proxy_data.proxies,
          (entry) => {
            if (typeof entry !== "string")
              return proxy(
                entry.ip,
                proxyPort,
                values.protocol,
                entry.username,
                entry.password,
              );
            const parsed = parseNormalProxy(entry, values.protocol);
            if (Result.isFailure(parsed))
              return Effect.fail(ProviderApiError.new("response"));
            const ip = parsed.success.address.slice(7).replace(/:\d+$/u, "");
            return proxy(
              ip,
              proxyPort,
              values.protocol,
              parsed.success.username,
              parsed.success.password,
            );
          },
          { concurrency: 1 },
        );
        break;
      }
      case "decodo": {
        // This documented generator returns HTTP endpoints only.
        if (values.protocol !== ProxyProto_Type.HTTP)
          return yield* ProviderApiError.new("response");
        if (values.country && !/^[a-zA-Z]{2}$/u.test(values.country))
          return yield* ProviderApiError.new("response");
        const query = new URLSearchParams({
          username: yield* required(values.username),
          password: values.password,
          count: String(values.limit),
          session_type: "sticky",
          session_time: "60",
          output_format: "protocol:auth@endpoint",
          response_format: "json",
          protocol: "http",
        });
        if (values.country) query.set("country", values.country.toLowerCase());
        const result = yield* json(
          `https://api.decodo.com/v2/endpoints-custom/back-connect?${query}`,
          {},
        );
        const lines = yield* parse(
          Schema.String.pipe(Schema.Array, Schema.mutable),
          typeof result === "string" ? yield* parseJsonString(result) : result,
        );
        proxies = yield* textProxies(lines.join("\n"));
        break;
      }
      case "oxylabs": {
        if (values.protocol !== ProxyProto_Type.HTTP)
          return yield* ProviderApiError.new("response");
        const bytes = new TextEncoder().encode(
          `${yield* required(values.username)}:${values.password}`,
        );
        const auth = btoa(
          Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""),
        );
        const listResponse = yield* json(
          `https://api.oxylabs.io/v1/proxies/lists/${yield* resource(values.resourceId)}`,
          { Authorization: `Basic ${auth}` },
        );
        const data = yield* parse(
          Schema.Struct({ ip: host, port }).pipe(Schema.Array, Schema.mutable),
          listResponse,
        );
        proxies = yield* Effect.forEach(
          data,
          (entry) =>
            proxy(
              entry.ip,
              entry.port,
              values.protocol,
              values.username,
              values.password,
            ),
          { concurrency: 1 },
        );
        break;
      }
      case "thordata": {
        const result = yield* json(
          "https://api.thordata.com/api/gateway/queryListIsp",
          {
            sign: yield* required(values.sign),
            apiKey: yield* required(values.apiKey),
          },
          "POST",
        );
        const envelope = yield* parse(
          Schema.Struct({ code: Schema.Finite, data: Schema.Unknown }),
          result,
        );
        if (envelope.code !== 200)
          return yield* ProviderApiError.new("rejected");
        const data = yield* parse(
          Schema.Struct({
            ip: host,
            port,
            user: Schema.String,
            pwd: Schema.String,
          }).pipe(Schema.Array, Schema.mutable),
          envelope.data,
        );
        proxies = yield* Effect.forEach(
          data,
          (entry) =>
            proxy(entry.ip, entry.port, values.protocol, entry.user, entry.pwd),
          { concurrency: 1 },
        );
        break;
      }
    }
    if (proxies.length > MAX_PROVIDER_PROXIES)
      return yield* ProviderApiError.new("limit");
    if (proxies.length === 0) return yield* ProviderApiError.new("empty");
    return newProviderProxies(proxies);
  });
}

function parseJsonString(value: string) {
  return parse(Schema.fromJsonString(Schema.Unknown), value);
}

export interface SellerOrder {
  product: "ipv4" | "ipv6" | "isp";
  country: string;
  period: string;
  quantity: number;
  coupon: string;
}
export interface SellerQuote {
  total: number;
  balance: number;
  currency: string;
}

function sellerOrderBody(order: SellerOrder) {
  if (
    !["ipv4", "ipv6", "isp"].includes(order.product) ||
    !/^[A-Z]{3}$/u.test(order.country) ||
    !/^[\w-]+$/u.test(order.period) ||
    !Number.isInteger(order.quantity) ||
    order.quantity < 1 ||
    order.quantity > MAX_PROVIDER_PROXIES
  )
    return Effect.fail(ProviderApiError.new("response"));
  return Effect.succeed({
    sectionCode: order.product,
    countryId: order.country,
    periodId: order.period,
    quantity: order.quantity,
    coupon: order.coupon,
    paymentId: "balance",
    generateAuth: "N",
    customTargetName: "Minecraft",
  });
}

const encodeSellerOrder = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Unknown),
);

function sellerQuoteEffect(key: string, order: SellerOrder) {
  return Effect.gen(function* () {
    const payload = yield* sellerOrderBody(order);
    const body = yield* encodeSellerOrder(payload).pipe(
      Effect.mapError(() => ProviderApiError.new("response")),
    );
    const result = yield* providerJsonEffect({
      url: `${yield* sellerBase(key)}/order/calc`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    const data = yield* sellerData(result);
    return yield* parse(
      Schema.Struct({
        total: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isFinite(),
        ),
        balance: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isFinite(),
        ),
        currency: Schema.String.check(Schema.isMinLength(1)),
      }),
      data,
    );
  });
}

export function quoteSellerOrder(key: string, order: SellerOrder) {
  return sellerQuoteEffect(key, order);
}

export function purchaseSellerOrder(
  key: string,
  order: SellerOrder,
  quote: SellerQuote,
) {
  return Effect.gen(function* () {
    const current = yield* sellerQuoteEffect(key, order);
    if (
      current.total !== quote.total ||
      current.currency !== quote.currency ||
      current.balance < current.total
    )
      return yield* ProviderApiError.new("priceChanged");
    const payload = yield* sellerOrderBody(order);
    const body = yield* encodeSellerOrder(payload).pipe(
      Effect.mapError(() => ProviderApiError.new("response")),
    );
    return yield* sentRequest(
      Effect.gen(function* () {
        const result = yield* providerJsonEffect({
          url: `${yield* sellerBase(key)}/order/make`,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        const data = yield* sellerData(result);
        const response = yield* parse(
          Schema.Struct({
            orderId: Schema.Union([Schema.String, Schema.Finite]).pipe(
              Schema.decodeTo(Schema.String, {
                decode: SchemaGetter.transform(String),
                encode: SchemaGetter.passthrough(),
              }),
            ),
          }),
          data,
        );
        return response.orderId;
      }),
    );
  });
}
