import { expect, test } from "bun:test";
import { Cause, Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import {
  connectionError,
  makeServerConnectionAtom,
} from "./use-server-connection.ts";

test("a rejected address is the error the form shows", async () => {
  const registry = AtomRegistry.make();
  const atom = makeServerConnectionAtom();
  registry.mount(atom);
  let connected = false;

  registry.set(atom, {
    address: "ftp://example.com",
    token: "token",
    onConnected: () => {
      connected = true;
      return Promise.resolve();
    },
  });
  await Effect.runPromiseExit(
    AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
  );

  expect(connected).toBe(false);
  expect(String(connectionError(registry.get(atom)))).toContain(
    "Unsupported SoulFire server URL",
  );
});

test("an interrupted or running check shows no error", () => {
  expect(
    connectionError(Cause.interrupt().pipe(AsyncResult.failure)),
  ).toBeNull();
  expect(
    connectionError(
      Cause.fail("Expired").pipe(AsyncResult.failure, AsyncResult.waiting),
    ),
  ).toBeNull();
  expect(connectionError(Cause.fail("Expired").pipe(AsyncResult.failure))).toBe(
    "Expired",
  );
});
