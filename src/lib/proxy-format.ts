import URI from "urijs";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import { stripAddressPrefix } from "@/lib/proxy-address";
import type { ProfileProxy } from "@/lib/types";

import { Number as Num, Result } from "effect";

const URI_PROXY_TYPES = new Map([
  ["http", ProxyProto_Type.HTTP],
  ["socks4", ProxyProto_Type.SOCKS4],
  ["socks5", ProxyProto_Type.SOCKS5],
]);

export function parseNormalProxy(
  line: string,
  type: ProxyProto_Type,
): Result.Result<ProfileProxy, string> {
  const endpointPattern = /^(\[[^\]]+\]|[^:@\s]+):(\d+)(?::(.*))?$/u;
  const flatParts = endpointPattern.exec(line);
  const atIndex = flatParts ? -1 : line.lastIndexOf("@");
  const endpoint = atIndex === -1 ? line : line.slice(atIndex + 1);
  const parts = flatParts ?? endpointPattern.exec(endpoint);
  if (!parts || (atIndex !== -1 && parts[3] !== undefined)) {
    return Result.fail("Invalid proxy format");
  }
  const port = Number(parts[2]);
  if (!Num.between(port, { minimum: 1, maximum: 65_535 })) {
    return Result.fail("Invalid proxy port");
  }

  const credentials = atIndex === -1 ? parts[3] : line.slice(0, atIndex);
  const separator = credentials?.indexOf(":") ?? -1;
  const username =
    separator === -1 ? credentials : credentials?.slice(0, separator);
  const password =
    separator === -1 ? undefined : credentials?.slice(separator + 1);
  const address = `${parts[1]}:${parts[2]}`;
  return Result.succeed({
    type,
    address: address.startsWith("/")
      ? `unix://${address}`
      : `inet://${address}`,
    username,
    password,
  });
}

export function parseURIProxy(
  line: string,
): Result.Result<ProfileProxy, string> {
  return Result.gen(function* () {
    const uri = yield* Result.try({
      try: () => new URI(line),
      catch: () => "Invalid proxy address",
    });
    const type = URI_PROXY_TYPES.get(uri.protocol().toLowerCase());
    if (type === undefined) return yield* Result.fail("Unsupported protocol");
    // URI.js normalizes hostless HTTP URLs; read Unix socket paths from the input.
    const unixPath = /^[^:]+:\/\/(?:[^/]*@)?(\/[^?#]*)/u.exec(line)?.[1];
    const host = uri.host();
    if (!unixPath && !host) return yield* Result.fail("Invalid proxy address");
    if (!unixPath) {
      // A network proxy needs a port, and a path would be silently dropped.
      const port = Number(uri.port());
      if (!Number.isInteger(port) || port < 1 || port > 65_535)
        return yield* Result.fail("Invalid proxy port");
      if (uri.path() !== "" && uri.path() !== "/")
        return yield* Result.fail("Invalid proxy address");
    }
    return {
      type,
      address: unixPath ? `unix://${unixPath}` : `inet://${host}`,
      username: uri.username() === "" ? undefined : uri.username(),
      password: uri.password() === "" ? undefined : uri.password(),
    };
  });
}

export function formatProxyAsURI(proxy: ProfileProxy): string {
  const address = stripAddressPrefix(proxy.address);
  const protocol = ProxyProto_Type[proxy.type].toLowerCase();
  if (proxy.username) {
    const username = encodeURIComponent(proxy.username);
    const credentials = proxy.password
      ? `${username}:${encodeURIComponent(proxy.password)}`
      : username;
    return `${protocol}://${credentials}@${address}`;
  }
  return `${protocol}://${address}`;
}

export function formatProxyAsFlat(proxy: ProfileProxy): string {
  const address = stripAddressPrefix(proxy.address);
  if (proxy.username && proxy.password) {
    return `${address}:${proxy.username}:${proxy.password}`;
  }
  return proxy.username ? `${address}:${proxy.username}` : address;
}
