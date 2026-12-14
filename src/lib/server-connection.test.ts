import assert from "node:assert/strict";
import { test } from "node:test";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Effect, Exit, Fiber } from "effect";
import { ClientService } from "@/generated/soulfire/client_pb";
import { effectTest } from "@/tests/effect-test";
import {
  normalizeServerAddress,
  verifyServerConnection,
} from "./server-connection";

test("connection URLs preserve server path prefixes and reject non-HTTP URLs", () => {
  assert.equal(
    normalizeServerAddress(" https://example.com/soulfire/?ignored=1#login "),
    "https://example.com/soulfire",
  );
  for (const address of [
    "ftp://example.com",
    "ws://example.com",
    "https://user:secret@example.com",
    "invalid",
  ]) {
    assert.throws(() => normalizeServerAddress(address));
  }
});

effectTest(
  "preflight returns an address only after the server accepts the request",
  () =>
    Effect.gen(function* () {
      let calls = 0;
      const transport = createRouterTransport(({ service }) => {
        service(ClientService, {
          getClientData: () => {
            calls++;
            return {};
          },
        });
      });
      const address = yield* verifyServerConnection(
        "http://localhost:38765/",
        "token",
        transport,
      );
      assert.equal(address, "http://localhost:38765");
      assert.equal(calls, 1);
    }),
);

effectTest(
  "preflight preserves rejected credentials and aborted requests as failures",
  () =>
    Effect.gen(function* () {
      const transport = createRouterTransport(({ service }) => {
        service(ClientService, {
          getClientData: () => {
            throw new ConnectError("Expired", Code.Unauthenticated);
          },
        });
      });
      const error = yield* Effect.flip(
        verifyServerConnection("http://localhost", "expired", transport),
      );
      assert.ok(
        error instanceof ConnectError && error.code === Code.Unauthenticated,
      );
      const fiber = yield* Effect.forkChild(
        verifyServerConnection("http://localhost", "token", transport),
      );
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      assert.ok(Exit.isFailure(exit));
    }),
);
