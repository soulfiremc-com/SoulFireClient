import assert from "node:assert/strict";
import { test } from "bun:test";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Stream } from "effect";
import {
  jsonToValue,
  observeServerStream,
  parseJsonValue,
  valueToJson,
} from "./protobuf.ts";
import { rpcStream } from "./rpc";
import { stringifyJson } from "./json.ts";
import { effectTest, runTestPromise } from "@/tests/effect-test";

effectTest(
  "stream observers await each handler and complete after releasing the subscription",
  () =>
    Effect.gen(function* () {
      const events: string[] = [];
      let closed = false;
      const stream = rpcStream("Test.Watch", () =>
        Stream.make(1, 2).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              closed = true;
            }),
          ),
          Stream.toAsyncIterable,
        ),
      );
      yield* observeServerStream(stream, {
        onMessage: (value) =>
          runTestPromise(
            Effect.sync(() => {
              events.push(`start ${value}`);
            }).pipe(
              Effect.andThen(Effect.yieldNow),
              Effect.andThen(
                Effect.sync(() => {
                  events.push(`end ${value}`);
                }),
              ),
            ),
          ),
        onComplete: () => {
          assert.equal(closed, true);
          events.push("complete");
        },
      });
      assert.deepEqual(events, [
        "start 1",
        "end 1",
        "start 2",
        "end 2",
        "complete",
      ]);
    }),
);

effectTest(
  "stream handler failures release the subscription before reporting the original error",
  () =>
    Effect.gen(function* () {
      const failure = new Error("Import failed");
      let closed = false;
      let received: unknown;
      let completed = false;
      const stream = rpcStream("Test.Watch", () =>
        Stream.make(1, 2).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              closed = true;
            }),
          ),
          Stream.toAsyncIterable,
        ),
      );
      yield* observeServerStream(stream, {
        onMessage: () => runTestPromise(Effect.fail(failure)),
        onError: (error) => {
          assert.equal(closed, true);
          received = error;
        },
        onComplete: () => {
          completed = true;
        },
      });
      assert.equal(received, failure);
      assert.equal(completed, false);
    }),
);

effectTest(
  "stream observers suppress cancellation and report other Connect failures",
  () =>
    Effect.gen(function* () {
      for (const code of [Code.Canceled, Code.Unauthenticated]) {
        const failure = new ConnectError("Stopped", code);
        let received: unknown;
        let completed = false;
        yield* observeServerStream(Stream.fail(failure), {
          onError: (error) => {
            received = error;
          },
          onComplete: () => {
            completed = true;
          },
        });
        assert.equal(received, code === Code.Canceled ? undefined : failure);
        assert.equal(completed, false);
      }
    }),
);

test("metadata parsing preserves null and other false-like values through protobuf", () => {
  for (const value of [null, false, 0, "", { value: null, items: [null] }]) {
    const parsed = parseJsonValue(stringifyJson(value));
    assert.ok(parsed !== undefined);
    assert.deepEqual(valueToJson(jsonToValue(parsed)), value);
  }
});

test("invalid metadata JSON cannot become a stored null", () => {
  for (const input of ["", "undefined", "{", "null trailing"]) {
    assert.equal(parseJsonValue(input), undefined);
  }
});
