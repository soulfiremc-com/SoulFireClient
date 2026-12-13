import { TaggedError as TaggedFailure } from "effect/Schema";
import { Context, Effect, Schema } from "effect";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import {
  executeProviderRequestEffect,
  type ProviderRequest,
  type ProviderResponse,
  validateProviderRequest,
} from "@/lib/provider-request-policy.ts";

export type ProviderFetch = (
  request: ProviderRequest,
  signal?: AbortSignal,
) => Promise<ProviderResponse>;

const providerFailureReason = Schema.Literals([
  "network",
  "authentication",
  "rejected",
  "response",
  "empty",
  "limit",
  "priceChanged",
]);

export class ProviderApiError extends TaggedFailure<
  ProviderApiError,
  { readonly brand: unique symbol }
>()("ProviderApiError", {
  reason: providerFailureReason,
  message: Schema.String,
  // The request may have reached the provider, such as a purchase whose
  // answer was lost. Only these failures leave an order's outcome unknown.
  sent: Schema.optionalKey(Schema.Boolean),
}) {
  static new(reason: typeof providerFailureReason.Type) {
    return ProviderApiError.make({
      reason,
      message: `Provider request failed: ${reason}`,
    });
  }
}

export class ProviderHttp extends Context.Service<
  ProviderHttp,
  {
    readonly request: (
      request: ProviderRequest,
    ) => Effect.Effect<ProviderResponse, ProviderApiError>;
  }
>()("soulfire/lib/provider-request/ProviderHttp") {}

const providerHttp: Context.Service.Shape<typeof ProviderHttp> = {
  request: (request) =>
    Effect.gen(function* () {
      yield* Effect.try({
        try: () => {
          validateProviderRequest(request);
        },
        catch: () => ProviderApiError.new("network"),
      });
      if (isDesktopApp())
        return yield* Effect.tryPromise({
          try: (signal) => desktop.providers.request(request, signal),
          catch: () => ProviderApiError.new("network"),
        });
      return yield* executeProviderRequestEffect(request).pipe(
        Effect.mapError(() => ProviderApiError.new("network")),
      );
    }),
};

/** Runs provider requests through the regular HTTP client. */
export const withProviderHttp = <A, E>(
  effect: Effect.Effect<A, E, ProviderHttp>,
): Effect.Effect<A, E> =>
  Effect.provideService(effect, ProviderHttp, providerHttp);

export async function runProviderEffect<A, E>(
  effect: Effect.Effect<A, E, ProviderHttp>,
  signal?: AbortSignal,
  fetcher?: ProviderFetch,
): Promise<A> {
  signal?.throwIfAborted();
  const service = fetcher
    ? {
        request: (request: ProviderRequest) =>
          Effect.tryPromise({
            try: (requestSignal) => fetcher(request, requestSignal),
            catch: (error) =>
              Schema.is(ProviderApiError)(error)
                ? error
                : ProviderApiError.new("network"),
          }),
      }
    : providerHttp;
  try {
    const result = await Effect.runPromise(
      Effect.provideService(effect, ProviderHttp, service),
      { signal },
    );
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

/**
 * Marks the failures of a request that changes state at the provider, such as
 * a purchase. A lost connection or an unreadable answer there means the order
 * may exist. Run checks that send nothing outside this wrapper.
 */
export const sentRequest = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.mapError(effect, (error) =>
    Schema.is(ProviderApiError)(error) &&
    (error.reason === "network" || error.reason === "response")
      ? ProviderApiError.make({
          reason: error.reason,
          message: error.message,
          sent: true,
        })
      : error,
  );

export const providerResponseEffect = (request: ProviderRequest) =>
  Effect.flatMap(ProviderHttp, (service) => service.request(request));

export const providerTextEffect = (request: ProviderRequest) =>
  Effect.flatMap(providerResponseEffect(request), (result) => {
    if (result.status === 401 || result.status === 403)
      return Effect.fail(ProviderApiError.new("authentication"));
    // A server failure can happen after a purchase was accepted. Never retry it.
    if (result.status >= 500)
      return Effect.fail(ProviderApiError.new("response"));
    if (result.status < 200 || result.status >= 300)
      return Effect.fail(ProviderApiError.new("rejected"));
    return Effect.succeed(result.body);
  });

export const decodeProviderJson = (text: string) =>
  Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text).pipe(
    Effect.mapError(() => ProviderApiError.new("response")),
  );

export const providerJsonEffect = (request: ProviderRequest) =>
  Effect.flatMap(providerTextEffect(request), (text) =>
    decodeProviderJson(text),
  );
