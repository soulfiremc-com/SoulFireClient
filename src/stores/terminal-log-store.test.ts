import assert from "node:assert/strict";
import { afterEach, beforeEach, jest, test } from "bun:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  Code,
  ConnectError,
  createRouterTransport,
  type Transport,
} from "@connectrpc/connect";
import { Effect, Stream } from "effect";
import { AtomRegistry } from "effect/reactivity";
import {
  type LogScope,
  LogScopeSchema,
  LogStringSchema,
  type LogResponseSchema,
  LogsService,
} from "@/generated/soulfire/logs_pb";
import {
  mergeTerminalLines,
  terminalLogAtoms,
  toTerminalLine,
} from "./terminal-log-store";
import { advance } from "@/tests/fake-time";
import { deferred, untilAborted } from "@/tests/deferred";
import { effectTest, runTestPromise } from "@/tests/effect-test";

// Fake time keeps the flush, reconnect and retry delays exact on a slow runner.
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

const scope = () =>
  create(LogScopeSchema, { scope: { case: "global", value: {} } });
/** Opens a view of the logs of a scope, like a mounted terminal. */
function open(
  transport: Transport,
  logScope: LogScope = scope(),
  registry = AtomRegistry.make(),
) {
  const atoms = terminalLogAtoms(transport, logScope);
  const state = () => registry.get(atoms.state);
  return {
    atoms,
    registry,
    state,
    ids: () => state().entries.map((entry) => Number(entry.id)),
    close: registry.mount(atoms.session),
  };
}
/** Opens a view that the test scope also closes when the test ends. */
const openView = (...args: Parameters<typeof open>) =>
  Effect.acquireRelease(
    Effect.sync(() => open(...args)),
    (view) => Effect.sync(view.close),
  );

type LogEvent = MessageInitShape<typeof LogResponseSchema>;

/** Streams live log responses in order. */
const events = (...items: LogEvent[]) => Stream.fromIterable(items);

/** Emits nothing and ends when the effect does. */
const waitFor = (effect: Effect.Effect<unknown>) =>
  Stream.fromEffect(effect).pipe(Stream.drain);

/** Keeps a log stream open until the client cancels it. */
const untilCancelled = (signal: AbortSignal) =>
  waitFor(Effect.promise(() => untilAborted(signal)));

const message = (id: number) =>
  create(LogStringSchema, {
    id: String(id),
    message: String(id),
    timestamp: { seconds: BigInt(id), nanos: 0 },
  });

test("history merges with live messages by ID and retains a bounded buffer", () => {
  const current = [2, 3].map((id) => toTerminalLine(message(id)));
  const merged = mergeTerminalLines(
    current,
    [1, 2].map((id) => toTerminalLine(message(id))),
    true,
  );
  assert.deepEqual(
    merged.map((entry) => Number(entry.id)),
    [1, 2, 3],
  );
  assert.equal(merged[1], current[0]);
  assert.equal(
    mergeTerminalLines(current, [toTerminalLine(message(3))]),
    current,
  );
  const many = Array.from({ length: 600 }, (_, id) =>
    toTerminalLine(message(id)),
  );
  const bounded = mergeTerminalLines([], many);
  assert.equal(bounded.length, 500);
  assert.equal(Number(bounded[0]?.id), 100);
  assert.equal(Number(bounded[499]?.id), 599);
});

test("multiline messages retain the newest lines across buffer boundaries", () => {
  const large = toTerminalLine({
    ...message(1),
    message: Array.from({ length: 600 }, (_, line) => String(line)).join("\n"),
  });
  const bounded = mergeTerminalLines([toTerminalLine(message(0))], [large]);
  assert.equal(bounded.length, 1);
  assert.equal(bounded[0]?.id, large.id);
  assert.equal(bounded[0].lines, 500);
  assert.deepEqual(
    bounded[0].message.split("\n").map(Number),
    Array.from({ length: 500 }, (_, line) => line + 100),
  );
  assert.equal(mergeTerminalLines(bounded, [large]), bounded);

  // Small overflows keep the oldest entry, so the view can append in place.
  const latest = toTerminalLine(message(2));
  const appended = mergeTerminalLines(bounded, [latest]);
  assert.deepEqual(appended, [bounded[0], latest]);

  const overflow = Array.from({ length: 50 }, (_, id) =>
    toTerminalLine(message(id + 3)),
  );
  const updated = mergeTerminalLines(appended, overflow);
  assert.equal(updated.length, 52);
  assert.equal(updated[0]?.lines, 449);
  assert.equal(Number(updated[0].message.split("\n")[0]), 151);
  assert.equal(updated[1], latest);
  assert.equal(
    updated.reduce((total, entry) => total + entry.lines, 0),
    500,
  );
});

test("the buffer trims only after it overflows by a batch of lines", () => {
  let entries: ReturnType<typeof toTerminalLine>[] = [];
  let trims = 0;
  for (let id = 0; id < 700; id++) {
    const next = mergeTerminalLines(entries, [toTerminalLine(message(id))]);
    if (next[0] !== entries[0] && entries.length > 0) trims++;
    entries = next;
  }
  assert.ok(entries.length <= 550);
  assert.equal(entries.at(-1)?.id, "699");
  assert.ok(trims <= 4, `expected few trims, got ${trims}`);
});

effectTest(
  "views of one connection and scope share a stream that stops with the last view",
  () =>
    Effect.gen(function* () {
      let subscriptions = 0;
      let cancellations = 0;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () => ({ messages: [message(1)] }),
          subscribe: (_, context) =>
            Stream.suspend(() => {
              subscriptions++;
              return events({ message: message(2) });
            }).pipe(
              Stream.concat(
                waitFor(
                  Effect.sync(() => {
                    context.signal.addEventListener(
                      "abort",
                      () => {
                        cancellations++;
                      },
                      { once: true },
                    );
                  }),
                ),
              ),
              Stream.concat(untilCancelled(context.signal)),
              Stream.toAsyncIterable,
            ),
        });
      });
      const first = yield* openView(transport);
      const second = yield* openView(transport, scope(), first.registry);
      assert.equal(first.atoms.state, second.atoms.state);
      yield* advance(90);
      assert.equal(subscriptions, 1);
      assert.deepEqual(first.ids(), [1, 2]);
      first.close();
      yield* advance(10);
      assert.equal(cancellations, 0);
      second.close();
      yield* advance(10);
      assert.equal(cancellations, 1);
      // The closed scope keeps its logs for the next view.
      assert.deepEqual(open(transport, scope(), first.registry).ids(), [1, 2]);
    }),
);

effectTest("closed views keep cached logs for five minutes", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(LogsService, {
        getPrevious: () => ({ messages: [message(1)] }),
        // History is enough for this test.
        subscribe: (_, context) =>
          Stream.toAsyncIterable(untilCancelled(context.signal)),
      });
    });
    const view = yield* openView(transport);
    yield* advance(50);
    assert.deepEqual(view.ids(), [1]);
    view.close();
    // Let the registry remove the session and start the idle timer.
    for (let step = 0; step < 3; step++) {
      jest.advanceTimersByTime(0);
      yield* Effect.yieldNow;
    }
    // Reading the logs would restart the idle timer, so look at the cache.
    const cached = () => view.registry.getNodes().has(view.atoms.state);
    jest.advanceTimersByTime(5 * 60_000 - 1000);
    assert.equal(cached(), true);
    jest.advanceTimersByTime(2000);
    assert.equal(cached(), false);
    assert.deepEqual(view.ids(), []);
  }),
);

effectTest(
  "batches stream updates and rejects history that completes after disposal",
  () =>
    Effect.gen(function* () {
      const historyReady = deferred();
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () =>
            runTestPromise(
              historyReady.await.pipe(Effect.as({ messages: [message(0)] })),
            ),
          subscribe: (_, context) =>
            Stream.range(1, 10).pipe(
              Stream.map((id) => ({ message: message(id) })),
              Stream.concat(untilCancelled(context.signal)),
              Stream.toAsyncIterable,
            ),
        });
      });
      const view = yield* openView(transport);
      let updates = 0;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          view.registry.subscribe(view.atoms.state, () => {
            updates++;
          }),
        ),
        (unsubscribe) => Effect.sync(unsubscribe),
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          historyReady.resolve();
        }),
      );
      yield* advance(90);
      assert.equal(updates, 1);
      assert.equal(view.state().entries.length, 10);
      view.close();
      yield* advance(10);
      historyReady.resolve();
      yield* advance(10);
      assert.equal(view.state().historyLoaded, false);
      assert.equal(view.state().entries.length, 10);
    }),
);

effectTest(
  "restarted sessions reject an older snapshot that ignored cancellation",
  () =>
    Effect.gen(function* () {
      const oldGate = deferred();
      let requests = 0;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () =>
            runTestPromise(
              ++requests === 1
                ? oldGate.await.pipe(Effect.as({ messages: [message(0)] }))
                : Effect.succeed({ messages: [message(20)] }),
            ),
          subscribe: (_, context) =>
            events({ message: message(10) }).pipe(
              Stream.concat(untilCancelled(context.signal)),
              Stream.toAsyncIterable,
            ),
        });
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          oldGate.resolve();
        }),
      );
      const old = open(transport);
      yield* advance(10);
      old.close();
      yield* advance(10);
      const view = yield* openView(transport, scope(), old.registry);
      yield* advance(90);
      oldGate.resolve();
      yield* advance(10);
      assert.deepEqual(view.ids(), [10, 20]);
      assert.equal(view.state().historyLoaded, true);
    }),
);

effectTest(
  "streams reconnect after completion and stop retrying when released",
  () =>
    Effect.gen(function* () {
      let subscriptions = 0;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () => ({ messages: [] }),
          subscribe: () =>
            Stream.suspend(() => {
              subscriptions++;
              return events({ message: message(subscriptions) });
            }).pipe(Stream.toAsyncIterable),
        });
      });
      const view = yield* openView(transport);
      yield* advance(1150);
      assert.equal(subscriptions, 2);
      view.close();
      yield* advance(1100);
      assert.equal(subscriptions, 2);
    }),
);

test("a newer history window keeps older cached logs ordered before trimming", () => {
  const previous = Array.from({ length: 500 }, (_, id) =>
    toTerminalLine(message(id)),
  );
  const history = Array.from({ length: 360 }, (_, id) =>
    toTerminalLine(message(id + 201)),
  );
  const merged = mergeTerminalLines(previous, history, true);
  assert.deepEqual(
    merged.map((entry) => Number(entry.id)),
    Array.from({ length: 500 }, (_, id) => id + 61),
  );
  assert.equal(merged[0], previous[61]);
});

const logEntry = (sequence: number) =>
  toTerminalLine({ ...message(1), id: `1000-${sequence}` });

test("logs in the same millisecond use their numeric sequence for ordering", () => {
  const merged = mergeTerminalLines(
    [logEntry(9)],
    [logEntry(10), logEntry(11)],
    true,
  );
  assert.deepEqual(
    merged.map((mergedEntry) => Number(mergedEntry.id.split("-")[1])),
    [9, 10, 11],
  );
});

effectTest(
  "reconnecting catches up retained history without duplicating live entries",
  () =>
    Effect.gen(function* () {
      let subscriptions = 0;
      let history = [message(1)];
      const firstEnded = deferred();
      let started = false;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () => ({ messages: history }),
          subscribe: (_, context) =>
            Stream.suspend(() => {
              if (++subscriptions === 1) {
                return events({ message: message(1) }).pipe(
                  Stream.concat(waitFor(firstEnded.await)),
                );
              }
              history = [message(1), message(2), message(3)];
              return events({ message: message(3) }).pipe(
                Stream.concat(
                  waitFor(
                    Effect.sync(() => {
                      started = true;
                    }),
                  ),
                ),
                Stream.concat(untilCancelled(context.signal)),
              );
            }).pipe(Stream.toAsyncIterable),
        });
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          firstEnded.resolve();
        }),
      );
      const view = yield* openView(transport);
      yield* advance(90);
      history = [message(1), message(2)];
      firstEnded.resolve();
      yield* advance(2500, () => started);
      assert.ok(started, "Log subscription did not reconnect");
      yield* advance(90);
      assert.deepEqual(view.ids(), [1, 2, 3]);
    }),
);

effectTest(
  "the first live response queues catch-up behind an in-flight snapshot",
  () =>
    Effect.gen(function* () {
      const snapshotGate = deferred();
      const snapshotReady = deferred();
      let requests = 0;
      let active = 0;
      let peak = 0;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () =>
            runTestPromise(
              Effect.gen(function* () {
                peak = Math.max(peak, ++active);
                const initial = ++requests === 1;
                if (initial) {
                  snapshotReady.resolve();
                  yield* snapshotGate.await;
                }
                active--;
                return {
                  messages: initial
                    ? [message(1)]
                    : [message(1), message(2), message(3)],
                };
              }),
            ),
          subscribe: (_, context) =>
            waitFor(snapshotReady.await).pipe(
              Stream.concat(events({ message: message(3) })),
              Stream.concat(untilCancelled(context.signal)),
              Stream.toAsyncIterable,
            ),
        });
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          snapshotGate.resolve();
        }),
      );
      const view = yield* openView(transport);
      yield* advance(90);
      assert.deepEqual(view.ids(), [3]);
      snapshotGate.resolve();
      yield* advance(90);
      assert.deepEqual(view.ids(), [1, 2, 3]);
      assert.equal(peak, 1);
      assert.equal(requests, 2);
    }),
);

effectTest(
  "releasing one scope stops its own stream and leaves other scopes open",
  () =>
    Effect.gen(function* () {
      const streams = new Set<string>();
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () => ({ messages: [] }),
          subscribe: (request, context) => {
            const key = request.scope?.scope.case ?? "";
            return Stream.suspend(() => {
              streams.add(key);
              return events({ message: message(1) });
            }).pipe(
              Stream.concat(untilCancelled(context.signal)),
              Stream.concat(
                waitFor(
                  Effect.sync(() => {
                    streams.delete(key);
                  }),
                ),
              ),
              Stream.toAsyncIterable,
            );
          },
        });
      });
      const global = yield* openView(transport);
      const personal = yield* openView(
        transport,
        create(LogScopeSchema, { scope: { case: "personal", value: {} } }),
        global.registry,
      );
      yield* advance(90);
      assert.deepEqual([...streams].toSorted(), ["global", "personal"]);
      global.close();
      yield* advance(10);
      assert.deepEqual([...streams], ["personal"]);
      personal.close();
      yield* advance(10);
      assert.deepEqual([...streams], []);
    }),
);

const connected = (id: number, botAccountName: string) =>
  create(LogStringSchema, {
    id: String(id),
    message: "Connected to server",
    botAccountName,
    timestamp: { seconds: BigInt(id), nanos: 0 },
  });

effectTest("repeated message text from different sources stays visible", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(LogsService, {
        getPrevious: () => ({
          messages: [connected(1, "A"), connected(2, "B"), connected(3, "C")],
        }),
        subscribe: (_, context) =>
          events({ message: connected(4, "D") }).pipe(
            Stream.concat(untilCancelled(context.signal)),
            Stream.toAsyncIterable,
          ),
      });
    });
    const view = yield* openView(transport);
    yield* advance(90);
    assert.deepEqual(
      view.state().entries.map((entry) => entry.botAccountName),
      ["A", "B", "C", "D"],
    );
  }),
);

effectTest("a refused scope stops retrying until a view opens it again", () =>
  Effect.gen(function* () {
    let historyCalls = 0;
    let subscribeCalls = 0;
    const transport = createRouterTransport((router) => {
      router.service(LogsService, {
        getPrevious: () => {
          historyCalls++;
          return runTestPromise(
            Effect.fail(new ConnectError("denied", Code.PermissionDenied)),
          );
        },
        // The server refuses before it sends a message.
        subscribe: () =>
          Stream.suspend(() => {
            subscribeCalls++;
            return Stream.fail(
              new ConnectError("denied", Code.PermissionDenied),
            );
          }).pipe(Stream.toAsyncIterable),
      });
    });
    const view = yield* openView(transport);
    yield* advance(100);
    assert.equal(view.state().denied, true);
    assert.equal(view.state().historyLoaded, true);
    const calls = historyCalls + subscribeCalls;
    // A retry would start after about three seconds; none may start at all.
    yield* advance(3200);
    assert.equal(historyCalls + subscribeCalls, calls);
    view.close();
    yield* advance(10);
    const again = yield* openView(transport, scope(), view.registry);
    yield* advance(100);
    assert.ok(subscribeCalls >= 2, "opening again must retry");
    assert.equal(again.state().denied, true);
  }),
);

effectTest(
  "a refused scope drops the logs it cached while access was allowed",
  () =>
    Effect.gen(function* () {
      let allowed = true;
      const transport = createRouterTransport((router) => {
        router.service(LogsService, {
          getPrevious: () => {
            if (!allowed)
              return runTestPromise(
                Effect.fail(new ConnectError("denied", Code.PermissionDenied)),
              );
            return { messages: [message(1), message(2)] };
          },
          // The stream only reports refusal.
          subscribe: () =>
            Stream.suspend(() =>
              allowed
                ? Stream.never
                : Stream.fail(
                    new ConnectError("denied", Code.PermissionDenied),
                  ),
            ).pipe(Stream.toAsyncIterable),
        });
      });
      const view = yield* openView(transport);
      yield* advance(100);
      assert.deepEqual(view.ids(), [1, 2]);
      view.close();
      allowed = false;
      yield* advance(10);
      const again = yield* openView(transport, scope(), view.registry);
      yield* advance(100);
      assert.equal(again.state().denied, true);
      assert.deepEqual(again.state().entries, []);
    }),
);
