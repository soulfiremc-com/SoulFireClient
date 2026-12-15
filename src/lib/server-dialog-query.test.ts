import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Fiber } from "effect";
import {
  BotGetDialogResponseSchema,
  ServerDialogSchema,
} from "@/generated/soulfire/bot_pb";
import { applyServerDialogRefresh } from "./server-dialog-query";
import { assertDefined } from "@/lib/assert-defined";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { deferred } from "@/tests/deferred";

const queryKey = ["bot-dialog", "instance", "bot"];
let screens = 0;
/** A dialog response for a new screen. */
const dialog = () =>
  create(BotGetDialogResponseSchema, {
    dialog: create(ServerDialogSchema, { screenId: `screen-${++screens}` }),
  });
const screenIdOf = (response: ReturnType<typeof dialog>) =>
  assertDefined(response.dialog, "Expected the response to have a dialog")
    .screenId;

/** A query client that the test scope clears when the test ends. */
const makeQueryClient = Effect.acquireRelease(
  Effect.sync(() => new QueryClient()),
  (client) =>
    Effect.sync(() => {
      client.clear();
    }),
);

effectTest(
  "an old action refresh preserves its replacement and its pending poll",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      const original = dialog();
      client.setQueryData(queryKey, original);
      const oldResponse = deferred<ReturnType<typeof dialog>>();
      // The refresh runs while the test changes the cache.
      const refresh = yield* oldResponse.await.pipe(
        Effect.flatMap((state) =>
          applyServerDialogRefresh(
            client,
            queryKey,
            screenIdOf(original),
            state,
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      const replacement = dialog();
      client.setQueryData(queryKey, replacement);
      const cached = client.getQueryData(queryKey);
      const nextPoll = deferred<ReturnType<typeof dialog>>();
      let aborted = false;
      const poll = client.fetchQuery({
        queryKey,
        queryFn: ({ signal }) => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          return nextPoll.promise;
        },
      });
      // Settle the poll before the client is cleared, even when the test fails.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          nextPoll.resolve(replacement);
        }).pipe(Effect.andThen(Effect.exit(Effect.promise(() => poll)))),
      );
      oldResponse.resolve(original);
      yield* Fiber.join(refresh);
      assert.equal(client.getQueryData(queryKey), cached);
      assert.equal(aborted, false);
      nextPoll.resolve(replacement);
      yield* Effect.promise(() => poll);
    }),
);

effectTest(
  "a delayed refresh cannot resurrect a closed or removed dialog",
  () =>
    Effect.gen(function* () {
      const original = dialog();
      for (const current of [create(BotGetDialogResponseSchema), undefined]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const client = yield* makeQueryClient;
            if (current) client.setQueryData(queryKey, current);
            yield* applyServerDialogRefresh(
              client,
              queryKey,
              screenIdOf(original),
              original,
            );
            assert.equal(client.getQueryData(queryKey), current);
            assert.equal(
              client.getQueryCache().getAll().length,
              current ? 1 : 0,
            );
          }),
        );
      }
    }),
);

effectTest(
  "an accepted action can replace or close the screen it acted on",
  () =>
    Effect.gen(function* () {
      const original = dialog();
      for (const state of [dialog(), create(BotGetDialogResponseSchema)]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const client = yield* makeQueryClient;
            client.setQueryData(queryKey, original);
            yield* applyServerDialogRefresh(
              client,
              queryKey,
              screenIdOf(original),
              state,
            );
            assert.deepEqual(client.getQueryData(queryKey), state);
          }),
        );
      }
    }),
);

effectTest(
  "a screen replacement during query cancellation is also preserved",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      const original = dialog();
      const replacement = dialog();
      const cancelling = deferred();
      const release = deferred();
      const cancel = client.cancelQueries.bind(client);
      client.cancelQueries = (filters, options) =>
        Effect.promise(() => cancel(filters, options)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              cancelling.resolve();
            }),
          ),
          Effect.andThen(release.await),
          runTestPromise,
        );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          release.resolve();
        }),
      );
      client.setQueryData(queryKey, original);
      const refresh = yield* applyServerDialogRefresh(
        client,
        queryKey,
        screenIdOf(original),
        original,
      ).pipe(Effect.forkScoped({ startImmediately: true }));
      yield* cancelling.await;
      client.setQueryData(queryKey, replacement);
      const cached = client.getQueryData(queryKey);
      release.resolve();
      yield* Fiber.join(refresh);
      assert.equal(client.getQueryData(queryKey), cached);
    }),
);

effectTest(
  "a failed read invalidates state without failing the accepted action",
  () =>
    Effect.gen(function* () {
      const client = yield* makeQueryClient;
      const original = dialog();
      client.setQueryData(queryKey, original);
      yield* applyServerDialogRefresh(
        client,
        queryKey,
        screenIdOf(original),
        undefined,
      );
      assert.deepEqual(client.getQueryData(queryKey), original);
      assert.equal(client.getQueryState(queryKey)?.isInvalidated, true);
    }),
);
