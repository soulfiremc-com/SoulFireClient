import { TaggedError as TaggedFailure } from "effect/Schema";
import type { Transport } from "@connectrpc/connect";
import { Context, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Atom } from "effect/reactivity";
import { createTransport } from "@/lib/web-rpc.ts";

export class ServerTransportError extends TaggedFailure<
  ServerTransportError,
  { readonly brand: unique symbol }
>()("ServerTransportError", {
  message: Schema.String,
}) {}

/**
 * The transport for the signed-in session, read on every use so a new address
 * or token takes effect at once. It is `null` in demo mode.
 */
export class ServerTransport extends Context.Service<
  ServerTransport,
  {
    readonly current: Effect.Effect<Transport | null, ServerTransportError>;
  }
>()("soulfire/lib/atom-runtime/ServerTransport") {}

const serverTransportLayer = Layer.succeed(ServerTransport, {
  current: Effect.try({
    try: createTransport,
    catch: (cause) =>
      ServerTransportError.make({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  }),
});

/**
 * The shared Effect runtime for React code. Function atoms built with
 * `appRuntime.fn` run their effects here, so components never call
 * `Effect.runPromise` themselves. Add app-wide services to this layer.
 * Tests replace the layer with `initialValues: [[appRuntime.layer, layer]]`.
 */
export const appRuntime = Atom.runtime(serverTransportLayer);

/**
 * The Effect Atom runtime for actions that call web services outside the
 * SoulFire server through `HttpClient`, such as log uploads.
 */
export const httpRuntime = Atom.runtime(FetchHttpClient.layer);
