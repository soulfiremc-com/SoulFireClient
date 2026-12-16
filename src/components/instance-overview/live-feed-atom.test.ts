import { nowMillis } from "@/lib/clock.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, jest, test } from "bun:test";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Effect, Stream } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { InstanceLiveService } from "@/generated/soulfire/instance_live_pb";
import { liveFeedAtom } from "./live-feed-atom.ts";
import { untilAborted } from "@/tests/deferred";
import { effectTest } from "@/tests/effect-test";

function chat(botName: string, text: string) {
  return {
    botName,
    event: { case: "chat" as const, value: { plainText: text } },
  };
}

/** Animation frames that the next `advance` step runs. */
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;

/**
 * Runs fake timers and lets the stream react between steps. Each 50 ms step
 * is longer than a 16 ms frame, so every frame requested before it runs.
 */
const advance = (ms: number) =>
  Effect.gen(function* () {
    for (let elapsed = 0; elapsed < ms; elapsed += 50) {
      jest.advanceTimersByTime(50);
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(now());
      yield* Effect.yieldNow;
    }
  });

/** The fake time in milliseconds. */
const now = () => nowMillis();

/** Waits until the client cancels the stream. */
const untilCancelled = (signal: AbortSignal) =>
  Effect.promise(() => untilAborted(signal));

const { requestAnimationFrame, cancelAnimationFrame } = globalThis;

beforeEach(() => {
  jest.useFakeTimers();
  frames.clear();
  globalThis.requestAnimationFrame = (callback) => {
    const frame = ++nextFrame;
    frames.set(frame, callback);
    return frame;
  };
  globalThis.cancelAnimationFrame = (frame) => {
    frames.delete(frame);
  };
});

afterEach(() => {
  jest.useRealTimers();
  globalThis.requestAnimationFrame = requestAnimationFrame;
  globalThis.cancelAnimationFrame = cancelAnimationFrame;
});

effectTest(
  "the feed reconnects 3 seconds after an error and 1 second after the stream ends",
  () =>
    Effect.gen(function* () {
      const opened: number[] = [];
      let open = true;
      const transport = createRouterTransport((router) => {
        router.service(InstanceLiveService, {
          watchInstanceEvents: (_request, context) =>
            Stream.toAsyncIterable(
              Stream.suspend(() => {
                opened.push(now());
                if (opened.length === 1)
                  return Stream.fail(new ConnectError("", Code.Unavailable));
                const line = Stream.make(chat("bot", `line ${opened.length}`));
                if (opened.length === 2) return line;
                return line.pipe(
                  Stream.concat(
                    Stream.fromEffectDrain(
                      untilCancelled(context.signal).pipe(
                        Effect.andThen(
                          Effect.sync(() => {
                            open = false;
                          }),
                        ),
                      ),
                    ),
                  ),
                );
              }),
            ),
        });
      });
      const registry = AtomRegistry.make();
      const atom = liveFeedAtom(transport, "instance", undefined);
      const unmount = registry.mount(atom);
      yield* advance(100);
      assert.equal(registry.get(atom).reconnecting, true);
      yield* advance(3000);
      assert.equal(opened.length, 2);
      // The second stream ends after its event, so the feed waits again.
      assert.equal(registry.get(atom).reconnecting, true);
      yield* advance(1000);
      assert.equal(opened.length, 3);
      assert.deepEqual(
        opened.slice(1).map((time, index) => time - (opened[index] ?? 0)),
        [3000, 1000],
      );
      const state = registry.get(atom);
      assert.equal(state.reconnecting, false);
      assert.deepEqual(
        state.entries.map((entry) => (entry.kind === "chat" ? entry.text : "")),
        ["line 2", "line 3"],
      );
      unmount();
      yield* advance(100);
      assert.equal(open, false);
      yield* advance(5000);
      assert.equal(opened.length, 3);
    }),
);

effectTest(
  "a bot feed shows only that bot and renders a burst of events once",
  () =>
    Effect.gen(function* () {
      const transport = createRouterTransport((router) => {
        router.service(InstanceLiveService, {
          watchInstanceEvents: (_request, context) =>
            Stream.toAsyncIterable(
              Stream.fromIterable(
                ["a", "b", "a"].map((bot) => chat(bot, `from ${bot}`)),
              ).pipe(
                Stream.concat(
                  Stream.fromEffectDrain(untilCancelled(context.signal)),
                ),
              ),
            ),
        });
      });
      const registry = AtomRegistry.make();
      const atom = liveFeedAtom(transport, "instance", "a");
      let renders = 0;
      const unmount = registry.subscribe(atom, () => {
        renders++;
      });
      yield* Effect.addFinalizer(() => Effect.sync(unmount));
      yield* advance(200);
      assert.equal(renders, 1);
      assert.deepEqual(
        registry.get(atom).entries.map((entry) => entry.botNames),
        [["a"], ["a"]],
      );
    }),
);

test("the same instance and bot share one feed, and another bot gets its own", () => {
  const transport = createRouterTransport(() => {});
  const feed = liveFeedAtom(transport, "instance", "a");
  assert.equal(liveFeedAtom(transport, "instance", "a"), feed);
  assert.notEqual(liveFeedAtom(transport, "instance", "b"), feed);
  assert.notEqual(liveFeedAtom(transport, "instance", undefined), feed);
  assert.equal(
    liveFeedAtom(transport, "instance", undefined),
    liveFeedAtom(transport, "instance", undefined),
  );
});
