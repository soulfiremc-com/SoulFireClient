import { afterEach, beforeEach, expect, jest } from "bun:test";
import { create, fromBinary } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  PovInputEvent_Kind,
  PovInputEventSchema,
  PovInputRequestSchema,
  PovService,
} from "@/generated/soulfire/pov_pb";
import assert from "node:assert/strict";
import { Effect, Stream } from "effect";
import { startPovSession } from "./pov-session";
import { untilAborted } from "@/tests/deferred";
import { effectTest } from "@/tests/effect-test";

class Socket {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;
  bufferedAmount = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    Socket.instances.push(this);
  }
  sent: Uint8Array[] = [];
  send(data: Uint8Array) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
}

const originalSocket = globalThis.WebSocket;
const sessions: ReturnType<typeof startPovSession>[] = [];
beforeEach(() => {
  jest.useFakeTimers();
  Socket.instances = [];
  Object.defineProperty(globalThis, "WebSocket", {
    value: Socket,
    configurable: true,
  });
});
afterEach(() => {
  for (const session of sessions.splice(0)) session.stop();
  Object.defineProperty(globalThis, "WebSocket", {
    value: originalSocket,
    configurable: true,
  });
  jest.useRealTimers();
});
// Bun's fake timers leave setImmediate real, and Effect's scheduler yields
// through it. One yield waits a macrotask, so the microtasks that the session
// queued run first.
const settle = Effect.yieldNow;

function fixture(mode: "no-frame" | "frame" | "offline" | "transient") {
  let calls = 0;
  let signal: AbortSignal | undefined;
  const errors: Error[] = [];
  const transport = createRouterTransport(({ service }) => {
    service(PovService, {
      watch: (_request, context) =>
        Stream.toAsyncIterable(
          Stream.suspend(() => {
            calls++;
            signal = context.signal;
            if (mode === "offline")
              return Stream.fail(
                new ConnectError("Bot is not online", Code.FailedPrecondition),
              );
            if (mode === "transient" && calls === 1)
              return Stream.fail(
                new ConnectError("Disconnected", Code.Unavailable),
              );
            const frames =
              mode === "no-frame"
                ? Stream.empty
                : Stream.make({ inputToken: "test-input-token" });
            // The stream stays open until the client cancels it.
            return frames.pipe(
              Stream.concat(
                Stream.fromEffectDrain(
                  Effect.promise(() => untilAborted(context.signal)),
                ),
              ),
            );
          }),
        ),
    });
  });
  const session = startPovSession(
    transport,
    "ws://localhost/pov/input",
    "project",
    "bot",
    () => ({ width: 640, height: 480, maxFps: 60 }),
    () => {},
    (error) => {
      errors.push(error);
    },
    () => {},
    () => undefined,
  );
  sessions.push(session);
  return {
    session,
    errors,
    calls: () => calls,
    aborted: () => signal?.aborted,
  };
}

effectTest(
  "a watch stream with no first frame stops after its connection deadline",
  () =>
    Effect.gen(function* () {
      const state = fixture("no-frame");
      yield* settle;
      expect(state.calls()).toBe(1);
      jest.advanceTimersByTime(35_000);
      yield* settle;
      expect(state.errors).toHaveLength(1);
      expect(ConnectError.from(state.errors[0]).code).toBe(
        Code.DeadlineExceeded,
      );
      expect(state.aborted()).toBe(true);
      jest.advanceTimersByTime(60_000);
      yield* settle;
      expect(state.calls()).toBe(1);
    }),
);

effectTest("the input WebSocket handshake shares the connection deadline", () =>
  Effect.gen(function* () {
    const state = fixture("frame");
    yield* settle;
    expect(Socket.instances).toHaveLength(1);
    jest.advanceTimersByTime(35_000);
    yield* settle;
    expect(state.errors).toHaveLength(1);
    expect(Socket.instances[0]?.readyState).toBe(3);
  }),
);

effectTest(
  "a connected stream clears the deadline and stop cancels all pending work",
  () =>
    Effect.gen(function* () {
      const state = fixture("frame");
      yield* settle;
      Socket.instances[0]?.open();
      jest.advanceTimersByTime(20_000);
      yield* settle;
      expect(state.errors).toHaveLength(0);
      expect(state.aborted()).toBe(false);
      state.session.stop();
      jest.advanceTimersByTime(60_000);
      yield* settle;
      expect(state.aborted()).toBe(true);
      expect(state.calls()).toBe(1);
      expect(state.errors).toHaveLength(0);
    }),
);

effectTest(
  "a slow reconnect after a working stream retries instead of failing",
  () =>
    Effect.gen(function* () {
      const state = fixture("frame");
      yield* settle;
      const first = Socket.instances[0];
      assert.ok(first != null, "No first socket");
      first.open();
      first.close();
      yield* settle;
      jest.advanceTimersByTime(500);
      yield* settle;
      expect(state.calls()).toBe(2);
      jest.advanceTimersByTime(35_000);
      yield* settle;
      expect(state.errors).toHaveLength(0);
      jest.advanceTimersByTime(500);
      yield* settle;
      expect(state.calls()).toBe(2);
      jest.advanceTimersByTime(500);
      yield* settle;
      expect(state.calls()).toBe(3);
    }),
);

effectTest(
  "a first input socket that closes before opening stops the session",
  () =>
    Effect.gen(function* () {
      const state = fixture("frame");
      yield* settle;
      const socket = Socket.instances[0];
      assert.ok(socket != null, "No socket");
      socket.close();
      yield* settle;
      jest.advanceTimersByTime(60_000);
      yield* settle;
      expect(state.calls()).toBe(1);
      expect(state.errors).toHaveLength(1);
      expect(ConnectError.from(state.errors[0]).code).toBe(Code.Unavailable);
    }),
);

effectTest(
  "reconnects back off and give up when the input socket never opens",
  () =>
    Effect.gen(function* () {
      const state = fixture("frame");
      yield* settle;
      const first = Socket.instances[0];
      assert.ok(first != null, "No first socket");
      first.open();
      first.close();
      yield* settle;
      const delays = [500, 1000, 2000, 4000, 5000];
      for (const [index, delay] of delays.entries()) {
        jest.advanceTimersByTime(delay - 1);
        yield* settle;
        expect(state.calls()).toBe(index + 1);
        jest.advanceTimersByTime(1);
        yield* settle;
        expect(state.calls()).toBe(index + 2);
        // Each new stream sends a frame, but its input socket fails.
        const socket = Socket.instances[index + 1];
        assert.ok(socket != null, "No socket");
        socket.close();
        yield* settle;
      }
      expect(state.errors).toHaveLength(1);
      expect(ConnectError.from(state.errors[0]).code).toBe(Code.Unavailable);
      jest.advanceTimersByTime(60_000);
      yield* settle;
      expect(state.calls()).toBe(delays.length + 1);
    }),
);

effectTest("input is sent in one batch shortly after it is queued", () =>
  Effect.gen(function* () {
    const state = fixture("frame");
    yield* settle;
    const socket = Socket.instances[0];
    assert.ok(socket != null, "No socket");
    socket.open();
    state.session.capture(true);
    const sent = socket.sent.length;
    for (const code of [87, 65])
      state.session.enqueue(
        create(PovInputEventSchema, {
          kind: PovInputEvent_Kind.KEY,
          code,
          action: 1,
        }),
      );
    // The flush worker wakes on Effect's scheduler, which uses setImmediate.
    // Fake timers leave setImmediate real, so wait for one turn.
    yield* Effect.yieldNow;
    yield* settle;
    expect(socket.sent).toHaveLength(sent);
    jest.advanceTimersByTime(15);
    yield* settle;
    expect(socket.sent).toHaveLength(sent);
    jest.advanceTimersByTime(1);
    yield* settle;
    expect(socket.sent).toHaveLength(sent + 1);
    const input = socket.sent.at(-1);
    assert.ok(input != null, "No input");
    const request = fromBinary(PovInputRequestSchema, input);
    expect(request.events.map((event) => event.code)).toEqual([87, 65]);
  }),
);

effectTest("offline bots stop instead of reconnecting forever", () =>
  Effect.gen(function* () {
    const state = fixture("offline");
    yield* settle;
    jest.advanceTimersByTime(60_000);
    yield* settle;
    expect(state.calls()).toBe(1);
    expect(state.errors).toHaveLength(1);
    expect(ConnectError.from(state.errors[0]).code).toBe(
      Code.FailedPrecondition,
    );
  }),
);

effectTest(
  "transient stream failures still reconnect with a fresh attempt",
  () =>
    Effect.gen(function* () {
      const state = fixture("transient");
      yield* settle;
      expect(state.calls()).toBe(1);
      jest.advanceTimersByTime(500);
      yield* settle;
      expect(state.calls()).toBe(2);
      expect(state.errors).toHaveLength(0);
      Socket.instances[0]?.open();
      state.session.stop();
    }),
);

effectTest(
  "stopping during reconnect backoff prevents another RPC attempt",
  () =>
    Effect.gen(function* () {
      const state = fixture("transient");
      yield* settle;
      state.session.stop();
      jest.advanceTimersByTime(60_000);
      yield* settle;
      expect(state.calls()).toBe(1);
      expect(state.errors).toHaveLength(0);
    }),
);

effectTest(
  "reconnecting releases the old socket and ignores its late callbacks",
  () =>
    Effect.gen(function* () {
      const state = fixture("frame");
      yield* settle;
      const first = Socket.instances[0];
      assert.ok(first != null, "No first socket");
      first.open();
      state.session.requestKeyFrame();
      const staleClose = first.onclose;
      assert.ok(staleClose != null, "No close handler");
      const staleOpen = first.onopen;
      assert.ok(staleOpen != null, "No open handler");
      const firstFrame = first.sent[0];
      assert.ok(firstFrame != null, "No first input");
      const firstInput = fromBinary(PovInputRequestSchema, firstFrame);
      assert.ok(first.onmessage != null, "No message handler");
      first.onmessage({ data: "9999" });
      const sentBeforeReconnect = first.sent.length;
      staleOpen();
      state.session.requestKeyFrame();
      expect(first.sent).toHaveLength(sentBeforeReconnect);
      yield* settle;
      expect(first.readyState).toBe(3);
      expect(first.onmessage).toBeNull();
      jest.advanceTimersByTime(500);
      yield* settle;
      expect(state.calls()).toBe(2);
      const second = Socket.instances[1];
      assert.ok(second != null, "No second socket");
      second.open();
      state.session.requestKeyFrame();
      const secondFrame = second.sent[0];
      assert.ok(secondFrame != null, "No second input");
      const secondInput = fromBinary(PovInputRequestSchema, secondFrame);
      expect(secondInput.sessionId).not.toBe(firstInput.sessionId);
      expect(secondInput.sequence).toBe(1n);
      expect(secondInput.captured).toBe(false);
      staleClose();
      yield* settle;
      jest.advanceTimersByTime(1000);
      yield* settle;
      expect(state.calls()).toBe(2);
      expect(second.readyState).toBe(Socket.OPEN);
      expect(state.errors).toHaveLength(0);
    }),
);

effectTest(
  "stopping before codec discovery finishes never opens a connection",
  () =>
    Effect.gen(function* () {
      const state = fixture("frame");
      state.session.stop();
      yield* settle;
      jest.advanceTimersByTime(60_000);
      yield* settle;
      expect(state.calls()).toBe(0);
      expect(Socket.instances).toHaveLength(0);
      expect(state.errors).toHaveLength(0);
    }),
);
