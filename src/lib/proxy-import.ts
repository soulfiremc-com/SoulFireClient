import { Result } from "effect";
import type { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import { parseNormalProxy, parseURIProxy } from "@/lib/proxy-format";
import type { ProfileProxy } from "@/lib/types";

export interface ProxyImport {
  proxies: ProfileProxy[];
  rejectedLines: number[];
}

export function parseProxyImport(
  text: string,
  type: ProxyProto_Type | "uri",
): ProxyImport {
  const result: ProxyImport = { proxies: [], rejectedLines: [] };
  for (const [index, raw] of text.split(/\r?\n/u).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const parsed =
      type === "uri" ? parseURIProxy(line) : parseNormalProxy(line, type);
    if (Result.isSuccess(parsed)) result.proxies.push(parsed.success);
    else result.rejectedLines.push(index + 1);
  }
  return result;
}
