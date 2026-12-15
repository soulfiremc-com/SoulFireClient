/// <reference types="bun" />
import { assertDefined } from "../../src/lib/assert-defined";
import { expect } from "bun:test";
import { EventEmitter } from "node:events";
import {
  CAST_APP_ID,
  PROTOCOL_VERSION,
  type ReceiverMessage,
  type SenderMessage,
} from "@soulfiremc/cast-protocol";
import { Context, Effect, Exit, Fiber, Layer, Scope } from "effect";
import { TestClock } from "effect/testing";
import {
  CastTransport,
  makeCastTransport,
  type CastBindings,
} from "./transport";
import { effectTest } from "@/tests/effect-test";

const device = { id: "tv", address: "192.0.2.1", port: 8009, name: "TV" };
const fixture = Effect.fn(function* (
  options: {
    deferConnect?: boolean;
    incompatible?: boolean;
    launchError?: boolean;
    deferHello?: boolean;
  } = {},
) {
  const events: string[] = [];
  const sent: SenderMessage[] = [];
  const session = {
    appId: CAST_APP_ID,
    sessionId: "receiver-session",
    transportId: "transport",
  };
  class Channel extends EventEmitter {
    send(message: SenderMessage) {
      sent.push(message);
      if (
        options.deferHello &&
        message.type === "HELLO" &&
        sent.filter((entry) => entry.type === "HELLO").length === 1
      )
        return;
      const reply: ReceiverMessage =
        message.type === "HELLO"
          ? {
              type: "READY",
              requestId: message.requestId,
              sessionId: message.sessionId,
              version: options.incompatible
                ? PROTOCOL_VERSION + 1
                : PROTOCOL_VERSION,
            }
          : {
              type: "ACK",
              requestId: message.requestId,
              sessionId: message.sessionId,
            };
      this.emit("message", reply);
    }
  }
  class Application extends EventEmitter {
    constructor(_client: unknown, _session: typeof session) {
      super();
    }
    session = session;
    channel = new Channel();
    createController() {
      return this.channel;
    }
    close() {
      this.emit("close");
    }
  }
  const clients: Platform[] = [];
  class Platform extends EventEmitter {
    closed = 0;
    connectCallback: (() => void) | undefined;
    application: Application | undefined;
    constructor() {
      super();
      clients.push(this);
    }
    connect(_options: { host: string; port: number }, callback: () => void) {
      this.connectCallback = callback;
      if (!options.deferConnect) callback();
    }
    close() {
      this.closed++;
    }
    getSessions(
      callback: (error: Error | null, sessions: (typeof session)[]) => void,
    ) {
      events.push("sessions");
      callback(null, [session]);
    }
    join(
      _session: typeof session,
      _application: unknown,
      callback: (error: Error | null, app: Application) => void,
    ) {
      events.push("join");
      this.application = new Application(this, session);
      callback(null, this.application);
    }
    receiver = {
      request: (
        _message: unknown,
        callback: (
          error: Error | null,
          response: {
            type: string;
            status?: { applications: (typeof session)[] };
          },
        ) => void,
      ) => {
        events.push("launch");
        callback(options.launchError ? new Error("launch unavailable") : null, {
          type: "RECEIVER_STATUS",
          status: { applications: [session] },
        });
      },
      stop: (_id: string, callback: (error: Error | null) => void) => {
        events.push("stop");
        callback(null);
      },
    };
  }
  const bindings: CastBindings = {
    Client: Platform,
    Application,
    JsonController: Channel,
  };
  const scope = yield* Scope.make();
  const dispose = Scope.close(scope, Exit.void);
  yield* Effect.addFinalizer(() => dispose);
  const context = yield* Layer.buildWithScope(
    makeCastTransport(() => bindings),
    scope,
  );
  const transport = Context.get(context, CastTransport);
  const open = (relaunch = false) =>
    transport.open(device, relaunch).pipe(Scope.provide(scope));
  return { events, sent, clients, open, dispose };
});

effectTest(
  "the callback transport validates its handshake and correlates replies",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      const channel = yield* f.open();
      expect(f.sent[0]?.type).toBe("HELLO");
      const reply = yield* channel.send({
        type: "PING",
        requestId: "ping",
        sessionId: channel.sessionId,
      });
      expect(reply.requestId).toBe("ping");
      yield* f.dispose;
      const client = assertDefined(
        f.clients[0],
        "The transport did not open a client",
      );
      expect(client.closed).toBe(1);
      expect(() =>
        client.emit("error", new Error("late socket error")),
      ).not.toThrow();
    }),
  { testServices: true },
);

effectTest(
  "Show on TV stops our existing receiver before launching and handshaking",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      yield* f.open(true);
      expect(f.events).toEqual(["sessions", "stop", "launch", "join"]);
    }),
  { testServices: true },
);

effectTest(
  "launch timeout closes its socket and late callbacks cannot create a session",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture({ deferConnect: true });
      const result = yield* f.open().pipe(Effect.flip, Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("15 seconds");
      const failure = yield* Fiber.join(result);
      expect(failure).toBeInstanceOf(Error);
      yield* f.dispose;
      expect(f.clients[0]?.closed).toBe(1);
      f.clients[0]?.connectCallback?.();
      expect(f.events).toEqual([]);
    }),
  { testServices: true },
);

effectTest(
  "a failed launch and a version mismatch release every acquired socket",
  () =>
    Effect.gen(function* () {
      for (const options of [{ launchError: true }, { incompatible: true }]) {
        const f = yield* fixture(options);
        const failure = yield* Effect.flip(f.open());
        expect(failure).toBeInstanceOf(Error);
        yield* f.dispose;
        expect(f.clients[0]?.closed).toBe(1);
      }
    }),
  { testServices: true },
);

effectTest(
  "post-login errors notify the session owner",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      const channel = yield* f.open();
      let errors = 0;
      channel.onFailure(() => {
        errors++;
      });
      f.clients[0]?.emit("error", new Error("device timeout"));
      expect(errors).toBe(1);
    }),
  { testServices: true },
);

effectTest(
  "a receiver that starts slowly can complete a repeated idempotent handshake",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture({ deferHello: true });
      const result = yield* Effect.forkChild(f.open());
      yield* Effect.yieldNow;
      yield* TestClock.adjust("3500 millis");
      const channel = yield* Fiber.join(result);
      expect(f.sent.filter((message) => message.type === "HELLO")).toHaveLength(
        2,
      );
      expect(f.sent[0]?.sessionId).toBe(channel.sessionId);
      expect(f.clients).toHaveLength(1);
    }),
  { testServices: true },
);
