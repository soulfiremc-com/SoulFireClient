import { TaggedError as TaggedFailure } from "effect/Schema";
import { createRpcClient } from "@/lib/rpc";
import { Schema, Effect } from "effect";
import type { Transport } from "@connectrpc/connect";
import { createGrpcWebTransport } from "@connectrpc/connect-web";
import { ClientService } from "@/generated/soulfire/client_pb";

/** SoulFire servers speak gRPC-Web over HTTP(S), and tokens carry the credentials. */
export function isSupportedServerUrl(address: string) {
  if (!URL.canParse(address.trim())) return false;
  const url = new URL(address.trim());
  return (
    ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
  );
}

class InvalidServerAddress extends TaggedFailure<
  InvalidServerAddress,
  { readonly brand: unique symbol }
>()("InvalidServerAddress", { message: Schema.String }) {}
export function normalizeServerAddress(address: string) {
  if (!isSupportedServerUrl(address)) {
    return Effect.fail(
      InvalidServerAddress.make({
        message: `Unsupported SoulFire server URL: ${address}`,
      }),
    );
  }
  const url = new URL(address.trim());
  url.search = "";
  url.hash = "";
  return Effect.succeed(url.toString().replace(/\/$/u, ""));
}

/**
 * Checks that the server accepts the token and returns the normalized
 * address. Interrupting it cancels the request.
 */
export const verifyServerConnection = Effect.fn("verifyServerConnection")(
  function* (address: string, token: string, transport?: Transport) {
    const normalizedAddress = yield* normalizeServerAddress(address);
    const client = createRpcClient(
      ClientService,
      transport ??
        createGrpcWebTransport({
          baseUrl: normalizedAddress,
          interceptors: [
            (next) => (request) => {
              request.header.set("Authorization", `Bearer ${token.trim()}`);
              return next(request);
            },
          ],
        }),
    );
    yield* client.getClientData({}, { timeoutMs: 15_000 });
    return normalizedAddress;
  },
);
