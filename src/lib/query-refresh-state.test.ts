import { runTestPromise } from "@/tests/run-test-promise";
import assert from "node:assert/strict";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { Effect } from "effect";
import { hasFailedRefresh, hasLostConnection } from "./query-refresh-state.ts";
import { deferred } from "@/tests/deferred";
import { FixtureError, effectTest } from "@/tests/effect-test";

/** A query client that the test scope clears when the test ends. */
const makeQueryClient = Effect.acquireRelease(
  Effect.sync(() => new QueryClient()),
  (client) =>
    Effect.sync(() => {
      client.clear();
    }),
);

/**
 * Subscribes to an observer like a mounted component. The returned
 * unsubscribe also runs when the test ends.
 */
const subscribe = (observer: {
  subscribe: (listener: () => void) => () => void;
}) =>
  Effect.acquireRelease(
    Effect.sync(() => observer.subscribe(() => {})),
    (stop) => Effect.sync(stop),
  );

effectTest(
  "cached refresh failures remain visible until successful recovery",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      let failing = true;
      const options = {
        queryKey: ["fleet"],
        queryFn: () => {
          if (failing)
            return FixtureError.make({ message: "Unavailable" }).pipe(
              Effect.fail,
              runTestPromise,
            );
          return 2;
        },
        retry: false as const,
        staleTime: Infinity,
      };
      client.setQueryData(options.queryKey, 4);
      const observer = new QueryObserver(client, options);
      yield* subscribe(observer);
      const query = observer.getCurrentQuery();
      assert.equal(hasFailedRefresh(query), false);
      yield* Effect.promise(() => observer.refetch());
      assert.equal(query.state.data, 4);
      assert.equal(hasFailedRefresh(query), true);
      failing = false;
      yield* Effect.promise(() => observer.refetch());
      assert.equal(query.state.data, 2);
      assert.equal(hasFailedRefresh(query), false);
    }),
);

effectTest(
  "an in-progress automatic retry still marks cached data as outdated",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      const retried = deferred();
      const recovery = deferred<number>();
      let attempts = 0;
      const options = {
        queryKey: ["fleet"],
        queryFn: () => {
          if (++attempts === 1)
            return FixtureError.make({ message: "Unavailable" }).pipe(
              Effect.fail,
              runTestPromise,
            );
          retried.resolve();
          return recovery.promise;
        },
        retry: 1,
        retryDelay: 0,
        staleTime: Infinity,
      };
      client.setQueryData(options.queryKey, 4);
      const observer = new QueryObserver(client, options);
      yield* subscribe(observer);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          recovery.resolve(2);
        }),
      );
      const refresh = observer.refetch();
      yield* retried.await;
      const query = observer.getCurrentQuery();
      assert.equal(query.state.fetchStatus, "fetching");
      assert.equal(hasFailedRefresh(query), true);
      recovery.resolve(2);
      yield* Effect.promise(() => refresh);
      assert.equal(hasFailedRefresh(query), false);
    }),
);

effectTest(
  "initial failures, disabled queries and inactive caches do not warn about stale data",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      const options = {
        queryKey: ["fleet"],
        queryFn: (): Promise<number> =>
          FixtureError.make({ message: "Unavailable" }).pipe(
            Effect.fail,
            runTestPromise,
          ),
        retry: false as const,
        staleTime: Infinity,
      };
      const observer = new QueryObserver(client, options);
      const stop = yield* subscribe(observer);
      yield* Effect.promise(() => observer.refetch());
      const query = observer.getCurrentQuery();
      assert.equal(hasFailedRefresh(query), false);
      client.setQueryData(options.queryKey, 4);
      yield* Effect.promise(() => observer.refetch());
      assert.equal(hasFailedRefresh(query), true);
      observer.setOptions({ ...options, enabled: false });
      assert.equal(hasFailedRefresh(query), false);
      observer.setOptions(options);
      stop();
      assert.equal(hasFailedRefresh(query), false);
    }),
);

effectTest(
  "a lost server shows as a lost connection until a poll succeeds",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      let failure: Error | null = ConnectError.from(
        new TypeError("Failed to fetch"),
      );
      const options = {
        queryKey: ["fleet"],
        queryFn: () => {
          if (failure) return runTestPromise(Effect.fail(failure));
          return 2;
        },
        retry: false as const,
        staleTime: Infinity,
      };
      client.setQueryData(options.queryKey, 4);
      const observer = new QueryObserver(client, options);
      yield* subscribe(observer);
      const query = observer.getCurrentQuery();
      yield* Effect.promise(() => observer.refetch());
      assert.equal(hasLostConnection(query), true);

      // A server that answers with a rejection is reachable.
      failure = new ConnectError("Invalid", Code.InvalidArgument);
      yield* Effect.promise(() => observer.refetch());
      assert.equal(hasFailedRefresh(query), true);
      assert.equal(hasLostConnection(query), false);

      failure = new ConnectError("Server stopped", Code.Unavailable);
      yield* Effect.promise(() => observer.refetch());
      assert.equal(hasLostConnection(query), true);
      failure = null;
      yield* Effect.promise(() => observer.refetch());
      assert.equal(hasLostConnection(query), false);
    }),
);
