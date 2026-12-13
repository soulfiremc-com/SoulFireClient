import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Schema, SchemaGetter, SchemaIssue, Result } from "effect";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import { parseNormalProxy, parseURIProxy } from "@/lib/proxy-format.ts";
import { getProxyKey } from "@/lib/proxy-selection.ts";
import {
  decodeProviderJson,
  ProviderApiError,
  providerJsonEffect,
  providerResponseEffect,
  providerTextEffect,
  runProviderEffect,
  sentRequest,
  type ProviderFetch,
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

function parse<T>(schema: Schema.ConstraintDecoder<T>, value: unknown): T {
  const result = Schema.decodeUnknownResult(schema, { errors: "all" })(value);
  if (!Result.isSuccess(result)) throw ProviderApiError.new("response");
  return result.success;
}

function proxy(
  ip: string,
  proxyPort: number,
  protocol: ProviderConnection["protocol"],
  username?: string | null,
  password?: string | null,
): ProfileProxy {
  const address = parse(host, ip);
  const formatted =
    address.includes(":") && !address.startsWith("[")
      ? `[${address}]`
      : address;
  return {
    type: protocol,
    address: `inet://${formatted}:${parse(port, proxyPort)}`,
    username: username || undefined,
    password: password ?? undefined,
  };
}

function required(value: string): string {
  if (!value.trim()) throw ProviderApiError.new("authentication");
  return value.trim();
}

function resource(value: string): string {
  if (!/^[\w-]+$/u.test(value)) throw ProviderApiError.new("response");
  return value;
}

function sellerBase(key: string): string {
  return `https://proxy-seller.com/personal/api/v2/${resource(required(key))}`;
}

const sellerResponse = Schema.Struct({
  status: Schema.String,
  data: Schema.Unknown,
});
function sellerData(value: unknown): unknown {
  const result = parse(sellerResponse, value);
  if (result.status !== "success") throw ProviderApiError.new("rejected");
  return result.data;
}

function textProxies(text: string): ProfileProxy[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        const result = parseURIProxy(line);
        if (!result) throw new Error("Unsupported protocol");
        return result;
      } catch {
        throw ProviderApiError.new("response");
      }
    });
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
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<ProfileProxy[]> {
  return runProviderEffect(
    Effect.gen(function* () {
      if (
        !Number.isInteger(values.limit) ||
        values.limit < 1 ||
        values.limit > MAX_PROVIDER_PROXIES
      )
        throw ProviderApiError.new("limit");
      let proxies: ProfileProxy[];
      switch (id) {
        case "webshare": {
          if (values.mode !== "direct" && values.mode !== "backbone")
            throw ProviderApiError.new("response");
          const results: ProfileProxy[] = [];
          const visited = new Set<string>();
          let next: string | null =
            `https://proxy.webshare.io/api/v2/proxy/list/?mode=${values.mode}&page=1&page_size=${Math.min(100, values.limit)}`;
          while (next && results.length < values.limit) {
            const target = new URL(next);
            if (
              target.origin !== "https://proxy.webshare.io" ||
              target.pathname !== "/api/v2/proxy/list/" ||
              target.username ||
              target.password ||
              visited.has(target.href)
            )
              throw ProviderApiError.new("response");
            visited.add(target.href);
            const response = yield* providerResponseEffect({
              url: target.href,
              method: "GET",
              headers: { Authorization: `Token ${required(values.apiKey)}` },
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
            const page = parse(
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
            if (visited.size > 100) throw ProviderApiError.new("limit");
            results.push(
              ...page.results.flatMap((entry) => {
                // In backbone mode, proxy_address is null on residential plans
                // and the port is for IP authorization. The API's valid
                // filter does not apply to backbone mode either.
                if (values.mode === "backbone")
                  return [
                    proxy(
                      WEBSHARE_BACKBONE_HOST,
                      WEBSHARE_BACKBONE_PORTS[values.protocol],
                      values.protocol,
                      entry.username,
                      entry.password,
                    ),
                  ];
                return entry.valid && entry.proxy_address !== null
                  ? [
                      proxy(
                        entry.proxy_address,
                        entry.port,
                        values.protocol,
                        entry.username,
                        entry.password,
                      ),
                    ]
                  : [];
              }),
            );
            next = page.next;
          }
          proxies = results.slice(0, values.limit);
          break;
        }
        case "proxy-seller": {
          if (!["ipv4", "ipv6", "isp"].includes(values.product))
            throw ProviderApiError.new("response");
          const filter = values.resourceId
            ? `?orderId=${encodeURIComponent(values.resourceId)}`
            : "";
          const listResponse = yield* json(
            `${sellerBase(values.apiKey)}/proxy/list/${values.product}${filter}`,
            {},
          );
          const data = parse(
            Schema.Struct({
              items: Schema.Struct({
                ip: host,
                port_socks: port,
                port_http: port,
                login: optionalCredential,
                password: optionalCredential,
              }).pipe(Schema.Array, Schema.mutable),
            }),
            sellerData(listResponse),
          );
          proxies = data.items.map((entry) =>
            proxy(
              entry.ip,
              values.protocol === ProxyProto_Type.SOCKS5
                ? entry.port_socks
                : entry.port_http,
              values.protocol,
              entry.login,
              entry.password,
            ),
          );
          break;
        }
        case "proxyscrape": {
          if (
            !["datacenter_shared", "datacenter_dedicated"].includes(
              values.product,
            )
          )
            throw ProviderApiError.new("response");
          const query = new URLSearchParams({
            protocol:
              values.protocol === ProxyProto_Type.SOCKS5 ? "socks" : "http",
            format: "credentials",
            credential_format: "3",
            type: "displayproxies",
            limit: String(values.limit),
          });
          const proxyText = yield* providerTextEffect({
            url: `https://api.proxyscrape.com/v4/account/${resource(values.resourceId)}/${values.product}/proxy-list?${query}`,
            method: "GET",
            headers: { "api-token": required(values.apiKey) },
          });
          proxies = textProxies(proxyText);
          break;
        }
        case "iproyal": {
          if (!/^\d+$/u.test(values.resourceId))
            throw ProviderApiError.new("response");
          const orderResponse = yield* json(
            `https://apid.iproyal.com/v1/reseller/orders/${values.resourceId}`,
            { "X-Access-Token": required(values.apiKey) },
          );
          const data = parse(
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
          proxies = data.proxy_data.proxies.map((entry) => {
            if (typeof entry !== "string")
              return proxy(
                entry.ip,
                proxyPort,
                values.protocol,
                entry.username,
                entry.password,
              );
            try {
              const parsed = parseNormalProxy(entry, values.protocol);
              const ip = parsed.address.slice(7).replace(/:\d+$/u, "");
              return proxy(
                ip,
                proxyPort,
                values.protocol,
                parsed.username,
                parsed.password,
              );
            } catch {
              throw ProviderApiError.new("response");
            }
          });
          break;
        }
        case "decodo": {
          // This documented generator returns HTTP endpoints only.
          if (values.protocol !== ProxyProto_Type.HTTP)
            throw ProviderApiError.new("response");
          if (values.country && !/^[a-zA-Z]{2}$/u.test(values.country))
            throw ProviderApiError.new("response");
          const query = new URLSearchParams({
            username: required(values.username),
            password: values.password,
            count: String(values.limit),
            session_type: "sticky",
            session_time: "60",
            output_format: "protocol:auth@endpoint",
            response_format: "json",
            protocol: "http",
          });
          if (values.country)
            query.set("country", values.country.toLowerCase());
          const result = yield* json(
            `https://api.decodo.com/v2/endpoints-custom/back-connect?${query}`,
            {},
          );
          const lines = parse(
            Schema.String.pipe(Schema.Array, Schema.mutable),
            typeof result === "string" ? parseJsonString(result) : result,
          );
          proxies = textProxies(lines.join("\n"));
          break;
        }
        case "oxylabs": {
          if (values.protocol !== ProxyProto_Type.HTTP)
            throw ProviderApiError.new("response");
          const bytes = new TextEncoder().encode(
            `${required(values.username)}:${values.password}`,
          );
          const auth = btoa(
            Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""),
          );
          const listResponse = yield* json(
            `https://api.oxylabs.io/v1/proxies/lists/${resource(values.resourceId)}`,
            { Authorization: `Basic ${auth}` },
          );
          const data = parse(
            Schema.Struct({ ip: host, port }).pipe(
              Schema.Array,
              Schema.mutable,
            ),
            listResponse,
          );
          proxies = data.map((entry) =>
            proxy(
              entry.ip,
              entry.port,
              values.protocol,
              values.username,
              values.password,
            ),
          );
          break;
        }
        case "thordata": {
          const result = yield* json(
            "https://api.thordata.com/api/gateway/queryListIsp",
            { sign: required(values.sign), apiKey: required(values.apiKey) },
            "POST",
          );
          const envelope = parse(
            Schema.Struct({ code: Schema.Finite, data: Schema.Unknown }),
            result,
          );
          if (envelope.code !== 200) throw ProviderApiError.new("rejected");
          const data = parse(
            Schema.Struct({
              ip: host,
              port,
              user: Schema.String,
              pwd: Schema.String,
            }).pipe(Schema.Array, Schema.mutable),
            envelope.data,
          );
          proxies = data.map((entry) =>
            proxy(entry.ip, entry.port, values.protocol, entry.user, entry.pwd),
          );
          break;
        }
      }
      if (proxies.length > MAX_PROVIDER_PROXIES)
        throw ProviderApiError.new("limit");
      if (proxies.length === 0) throw ProviderApiError.new("empty");
      return newProviderProxies(proxies);
    }).pipe(providerParsing),
    signal,
    fetcher,
  );
}

function parseJsonString(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw ProviderApiError.new("response");
  }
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
    throw ProviderApiError.new("response");
  return {
    sectionCode: order.product,
    countryId: order.country,
    periodId: order.period,
    quantity: order.quantity,
    coupon: order.coupon,
    paymentId: "balance",
    generateAuth: "N",
    customTargetName: "Minecraft",
  };
}

// The pure proxy decoders also serve synchronous consumers. Their domain
// errors become typed failures when they are used inside an Effect workflow.
const providerParsing = Effect.catchDefect((error) =>
  Schema.is(ProviderApiError)(error) ? Effect.fail(error) : Effect.die(error),
);

const encodeSellerOrder = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Unknown),
);

function sellerQuoteEffect(key: string, order: SellerOrder) {
  return Effect.gen(function* () {
    const body = yield* Effect.orDie(encodeSellerOrder(sellerOrderBody(order)));
    const result = yield* providerJsonEffect({
      url: `${sellerBase(key)}/order/calc`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    return parse(
      Schema.Struct({
        total: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isFinite(),
        ),
        balance: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isFinite(),
        ),
        currency: Schema.String.check(Schema.isMinLength(1)),
      }),
      sellerData(result),
    );
  }).pipe(providerParsing);
}

export function quoteSellerOrder(
  key: string,
  order: SellerOrder,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<SellerQuote> {
  return runProviderEffect(sellerQuoteEffect(key, order), signal, fetcher);
}

export function purchaseSellerOrder(
  key: string,
  order: SellerOrder,
  quote: SellerQuote,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<string> {
  return runProviderEffect(
    Effect.gen(function* () {
      const current = yield* sellerQuoteEffect(key, order);
      if (
        current.total !== quote.total ||
        current.currency !== quote.currency ||
        current.balance < current.total
      )
        return yield* ProviderApiError.new("priceChanged");
      const body = yield* Effect.orDie(
        encodeSellerOrder(sellerOrderBody(order)),
      );
      return yield* sentRequest(
        Effect.gen(function* () {
          const result = yield* providerJsonEffect({
            url: `${sellerBase(key)}/order/make`,
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          });
          return parse(
            Schema.Struct({
              orderId: Schema.Union([Schema.String, Schema.Finite]).pipe(
                Schema.decodeTo(Schema.String, {
                  decode: SchemaGetter.transform(String),
                  encode: SchemaGetter.passthrough(),
                }),
              ),
            }),
            sellerData(result),
          ).orderId;
        }).pipe(providerParsing),
      );
    }).pipe(providerParsing),
    signal,
    fetcher,
  );
}
