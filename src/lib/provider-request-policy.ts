import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Schema } from "effect";
import { Base64 } from "effect/encoding";

export class ProviderRequestError extends TaggedFailure<
  ProviderRequestError,
  { readonly brand: unique symbol }
>()("ProviderRequestError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Unknown),
}) {}

export interface ProviderRequest {
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string> | undefined;
  body?: string | undefined;
  // Binary downloads return their body as base64, because IPC and the text
  // body cannot carry raw bytes.
  responseType?: "base64" | undefined;
}

export interface ProviderResponse {
  status: number;
  // Response text, or base64 when the request asked for it.
  body: string;
  // Raw Retry-After header, for providers that rate limit with it.
  retryAfter?: string | undefined;
  // Raw Date header, so expiry times can be read against the server clock.
  date?: string | undefined;
}

// Fetch errors can include the credential-bearing request URL, so every
// transport failure gets the same message.
const connectionFailed = () =>
  ProviderRequestError.make({ message: "Provider connection failed" });

export function executeProviderRequestEffect(
  request: ProviderRequest,
  fetcher: (input: string, init?: RequestInit) => Promise<Response> = fetch,
): Effect.Effect<ProviderResponse, ProviderRequestError> {
  return Effect.gen(function* () {
    yield* Effect.try({
      try: () => {
        validateProviderRequest(request);
      },
      catch: (error) =>
        ProviderRequestError.make({
          message:
            error instanceof Error ? error.message : "Invalid provider request",
          cause: error,
        }),
    });
    return yield* Effect.scoped(
      Effect.gen(function* () {
        // One signal covers the request and its body, so an interruption
        // while the body downloads also stops the transfer.
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (aborter) =>
            Effect.sync(() => {
              aborter.abort();
            }),
        );
        const response = yield* Effect.tryPromise({
          try: () =>
            fetcher(request.url, {
              method: request.method,
              ...(request.headers && { headers: request.headers }),
              ...(request.body !== undefined && { body: request.body }),
              credentials: "omit",
              redirect: "error",
              referrerPolicy: "no-referrer",
              signal: controller.signal,
            }),
          catch: connectionFailed,
        });
        const body =
          request.responseType === "base64"
            ? yield* Effect.tryPromise({
                try: () => response.arrayBuffer(),
                catch: connectionFailed,
              }).pipe(Effect.map((buffer) => new Uint8Array(buffer)))
            : yield* Effect.tryPromise({
                try: () => response.text(),
                catch: connectionFailed,
              });
        if (body.length > 8_000_000) return yield* connectionFailed();
        const retryAfter = response.headers.get("retry-after");
        const date = response.headers.get("date");
        return {
          status: response.status,
          body: typeof body === "string" ? body : Base64.encode(body),
          ...(retryAfter !== null && { retryAfter }),
          ...(date !== null && { date }),
        };
      }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () => Effect.fail(connectionFailed()),
      }),
    );
  });
}

/**
 * Runs a provider request until it settles or the signal aborts. An abort
 * stops the request and fails it like a lost connection.
 */
export function executeProviderRequestUntil(
  request: ProviderRequest,
  fetcher: (input: string, init?: RequestInit) => Promise<Response>,
  signal: AbortSignal,
): Effect.Effect<ProviderResponse, ProviderRequestError> {
  return executeProviderRequestEffect(request, fetcher).pipe(
    Effect.raceFirst(
      Effect.callback<never, ProviderRequestError>((resume) => {
        const onAbort = () => {
          resume(Effect.fail(connectionFailed()));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
        return Effect.sync(() => {
          signal.removeEventListener("abort", onAbort);
        });
      }),
    ),
  );
}

const routes: [string, RegExp, ProviderRequest["method"][]][] = [
  ["https://proxy.webshare.io", /^\/api\/v2\/proxy\/list\/$/u, ["GET"]],
  [
    "https://proxy-seller.com",
    /^\/personal\/api\/v2\/[\w-]+\/(?:proxy\/list\/(?:ipv4|ipv6|isp|mobile|mix|mix_isp)|reference\/list\/(?:ipv4|ipv6|isp))$/u,
    ["GET"],
  ],
  [
    "https://proxy-seller.com",
    /^\/personal\/api\/v2\/[\w-]+\/order\/(?:calc|make)$/u,
    ["POST"],
  ],
  [
    "https://api.proxyscrape.com",
    /^\/v4\/account\/[\w-]+\/(?:datacenter_shared|datacenter_dedicated)\/proxy-list$/u,
    ["GET"],
  ],
  ["https://apid.iproyal.com", /^\/v1\/reseller\/orders\/\d+$/u, ["GET"]],
  [
    "https://api.decodo.com",
    /^\/v2\/endpoints-custom\/back-connect$/u,
    ["GET"],
  ],
  ["https://api.oxylabs.io", /^\/v1\/proxies\/lists(?:\/[\w-]+)?$/u, ["GET"]],
  ["https://api.thordata.com", /^\/api\/gateway\/queryListIsp$/u, ["POST"]],
  ["https://ravealts.com", /^\/api\/store\/products$/u, ["GET"]],
  [
    "https://localts.store",
    /^\/v1\/(?:me|products|orders|orders\/get-order)$/u,
    ["GET"],
  ],
  ["https://localts.store", /^\/v1\/products\/[\w-]+\/purchase$/u, ["POST"]],
  [
    "https://api.fernan.club",
    /^\/api\/v1\/(?:user\/me|store\/(?:stock|cooldown|purchases))$/u,
    ["GET"],
  ],
  [
    "https://api.fernan.club",
    /^\/api\/v1\/store\/purchases\/[\da-f-]{36}$/iu,
    ["GET"],
  ],
  ["https://api.fernan.club", /^\/api\/v1\/store\/purchase$/u, ["POST"]],
  ["https://altsmc.com", /^\/v1\/(?:me|products|orders)$/u, ["GET"]],
  ["https://altsmc.com", /^\/v1\/orders\/[\w-]+(?:\/delivery)?$/u, ["GET"]],
  ["https://altsmc.com", /^\/v1\/(?:quotes|orders)$/u, ["POST"]],
  ["https://app.nicealts.com", /^\/public\/stock$/u, ["GET"]],
  [
    "https://app.nicealts.com",
    /^\/api\/(?:balance|history|purchase)$/u,
    ["POST"],
  ],
  ["https://app.nicealts.com", /^\/api\/download-file$/u, ["GET"]],
];

// Requests can come from the renderer over IPC, so the shape is decoded first.
const isProviderRequestShape = Schema.is(
  Schema.Struct({
    url: Schema.String,
    method: Schema.Literals(["GET", "POST"]),
    headers: Schema.optional(Schema.Unknown),
    body: Schema.optional(Schema.Unknown),
    responseType: Schema.optional(Schema.Literal("base64")),
  }),
);

export function validateProviderRequest(
  value: unknown,
): asserts value is ProviderRequest {
  if (!isProviderRequestShape(value)) {
    throw new Error("Invalid provider request");
  }
  const url = new URL(value.url);
  if (
    url.username ||
    url.password ||
    url.hash ||
    !routes.some(
      ([origin, path, methods]) =>
        origin === url.origin &&
        path.test(url.pathname) &&
        methods.includes(value.method),
    )
  )
    throw new Error("Unsupported provider endpoint");
  if (
    value.body !== undefined &&
    (typeof value.body !== "string" ||
      value.body.length > 16_384 ||
      value.method !== "POST")
  ) {
    throw new Error("Invalid provider request body");
  }
  const allowedHeaders = new Set([
    "authorization",
    "content-type",
    "accept",
    "api-token",
    "x-access-token",
    "sign",
    "apikey",
    "x-api-key",
    "idempotency-key",
  ]);
  if (
    value.headers !== undefined &&
    (typeof value.headers !== "object" ||
      value.headers === null ||
      Array.isArray(value.headers))
  ) {
    throw new Error("Invalid provider request headers");
  }
  // oxlint-disable-next-line effecttsgo/prefer-effect-record -- The headers are an unvalidated object, which Record.toEntries cannot type.
  for (const [key, header] of Object.entries(value.headers ?? {})) {
    if (
      !allowedHeaders.has(key.toLowerCase()) ||
      typeof header !== "string" ||
      header.length > 8192 ||
      /[\r\n]/u.test(header)
    ) {
      throw new Error("Invalid provider request headers");
    }
  }
}
