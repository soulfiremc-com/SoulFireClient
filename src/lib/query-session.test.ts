import assert from "node:assert/strict";
import { CancelledError, QueryClient } from "@tanstack/react-query";
import {
  getQuerySessionId,
  resetQuerySession,
  synchronizeQuerySession,
} from "./query-session.ts";
import { assertDefined } from "@/lib/assert-defined";

import { Cause, Effect, Fiber, Record as Rec } from "effect";
import { pending } from "@/tests/deferred";
import { effectTest } from "@/tests/effect-test";

/**
 * Replaces the browser globals that the session code uses with fakes. The test
 * scope restores the originals when the test ends.
 */
const fakeBrowser = Effect.gen(function* () {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: (index) => Array.from(values.keys())[index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => {
      values.clear();
    },
  };
  let reloads = 0;
  const browser = new EventTarget();
  const globals = {
    localStorage: storage,
    location: {
      reload: () => {
        reloads += 1;
      },
    },
    addEventListener: browser.addEventListener.bind(browser),
    removeEventListener: browser.removeEventListener.bind(browser),
    dispatchEvent: browser.dispatchEvent.bind(browser),
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const previous = Rec.keys(globals).map(
        (key) =>
          [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
      );
      for (const [key, value] of Rec.toEntries(globals)) {
        Object.defineProperty(globalThis, key, { configurable: true, value });
      }
      return previous;
    }),
    (previous) =>
      Effect.sync(() => {
        for (const [key, descriptor] of previous) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor);
          else Reflect.deleteProperty(globalThis, key);
        }
      }),
  );
  return {
    storage,
    reloads: () => reloads,
    storageEvent: (key: string | null, storageArea: Storage = storage) => {
      const event = new Event("storage");
      Object.defineProperties(event, {
        key: { value: key },
        storageArea: { value: storageArea },
      });
      browser.dispatchEvent(event);
    },
  };
});

effectTest(
  "credential changes cancel old queries and distinguish local and remote session changes",
  () =>
    Effect.gen(function* () {
      const { storage, reloads, storageEvent } = yield* fakeBrowser;
      const client = yield* Effect.acquireRelease(
        Effect.sync(() => new QueryClient()),
        (queryClient) =>
          Effect.sync(() => {
            queryClient.clear();
          }),
      );
      const stop = yield* Effect.acquireRelease(
        Effect.sync(() => synchronizeQuerySession(client)),
        (unsubscribe) => Effect.sync(unsubscribe),
      );
      let aborted = false;
      // Wait for the query from the start, so its rejection is always handled.
      const fetch = yield* Effect.promise(() =>
        client.fetchQuery({
          queryKey: ["pending"],
          queryFn: ({ signal }) => {
            signal.addEventListener("abort", () => {
              aborted = true;
            });
            return pending<number>();
          },
        }),
      ).pipe(
        Effect.sandbox,
        Effect.flip,
        Effect.map(Cause.squash),
        Effect.forkChild({ startImmediately: true }),
      );
      const original = getQuerySessionId();
      resetQuerySession();
      assert.notEqual(getQuerySessionId(), original);
      assert.equal(aborted, true);
      assert.equal((yield* Fiber.join(fetch)) instanceof CancelledError, true);
      assert.equal(reloads(), 0);
      assert.equal(client.getQueryCache().getAll().length, 0);

      client.setQueryData(["retained"], 3);
      storageEvent("theme");
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
      storageEvent(null, {} as Storage);
      assert.equal(client.getQueryData(["retained"]), 3);
      const key = assertDefined(
        storage.key(0),
        "Expected storage.key(0) to exist",
      );
      // Another tab signs in with a new session.
      storage.setItem(key, "another-session");
      storageEvent(key);
      assert.equal(reloads(), 1);
      assert.equal(client.getQueryData(["retained"]), undefined);
      storageEvent(key);
      assert.equal(reloads(), 1);
      storage.clear();
      storageEvent(null);
      assert.equal(reloads(), 2);
      stop();
      storage.clear();
      storageEvent(null);
      assert.equal(reloads(), 2);
    }),
);
