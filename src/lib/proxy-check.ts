import type { ConnectError } from "@connectrpc/connect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Schema, Stream } from "effect";
import type { ProxyCheckResponse } from "@/generated/soulfire/proxy-check_pb";
import { externalCall } from "@/lib/external-call.ts";
import type { ProfileProxy } from "@/lib/types";

/** The server closed the check stream before it reported the end. */
export class ProxyCheckIncompleteError extends TaggedFailure<
  ProxyCheckIncompleteError,
  { readonly brand: unique symbol }
>()("ProxyCheckIncompleteError", {
  message: Schema.String,
}) {}

/**
 * Counts the results of a proxy check. Failed proxies are removed once, after
 * the server reports the end, so an interrupted check removes nothing.
 */
export const checkProxies = Effect.fn("checkProxies")(function* (
  responses: Stream.Stream<ProxyCheckResponse, ConnectError>,
  removeFailed: (proxies: ProfileProxy[]) => Promise<unknown>,
  onProgress: (progress: { success: number; failed: number }) => void,
) {
  let success = 0;
  let failed = 0;
  const failedProxies: ProfileProxy[] = [];
  let completed = false;
  yield* responses.pipe(
    Stream.takeUntil((response) => response.data.case === "end"),
    Stream.runForEach((response) =>
      Effect.sync(() => {
        if (response.data.case === "end") {
          completed = true;
          return;
        }
        if (response.data.case !== "single") return;
        const result = response.data.value;
        if (result.valid) success++;
        else {
          failed++;
          if (result.proxy) failedProxies.push(result.proxy);
        }
        onProgress({ success, failed });
      }),
    ),
  );
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- the stream callback sets completed
  if (!completed)
    return yield* ProxyCheckIncompleteError.make({
      message: "Proxy check ended without a completion message",
    });
  // Persist once, after consuming the results, instead of pausing the stream
  // for a settings write and query invalidation for every failed proxy.
  if (failedProxies.length > 0)
    yield* externalCall(() => removeFailed(failedProxies));
  return { success, failed };
});
