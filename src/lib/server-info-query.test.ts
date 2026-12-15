import assert from "node:assert/strict";
import { createRouterTransport } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Cause, Effect } from "effect";
import { ServerService } from "@/generated/soulfire/server_pb";
import { effectTest } from "@/tests/effect-test";
import { serverInfoQueryOptions } from "./server-info-query";

effectTest(
  "server info rejects a missing config before converting settings",
  () =>
    Effect.gen(function* () {
      const transport = createRouterTransport((router) => {
        router.service(ServerService, { getServerInfo: () => ({}) });
      });
      const client = new QueryClient({
        defaultOptions: { queries: { gcTime: 0, retry: false } },
      });
      const { cause: error } = yield* Effect.tryPromise({
        try: () => client.fetchQuery(serverInfoQueryOptions(transport)),
        catch: (cause) =>
          new Cause.UnknownError(cause, "Server info query failed"),
      }).pipe(Effect.flip);
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        "The server response is missing the server config",
      );
      assert.deepEqual(Reflect.get(error, "_tag"), "MissingServerConfig");
    }),
);
