import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Exit, Fiber } from "effect";
import { effectTest } from "@/tests/effect-test.ts";
import { PovAudioPlayer } from "./pov-audio-player";
import { pending as hang } from "@/tests/deferred";

const packet = (timestampUs: bigint) => ({
  timestampUs,
  data: new Uint8Array([1]),
});

test("audio playback bounds latency and releases queued audio on reset and close", () => {
  const originalDecoder = globalThis.AudioDecoder;
  const originalChunk = globalThis.EncodedAudioChunk;
  const decoders: FakeDecoder[] = [];
  let dataCloses = 0;
  let contextCloses = 0;
  let gainDisconnected = false;
  let gain = 0;
  const sources: { when: number; stopped: boolean; disconnected: boolean }[] =
    [];
  class FakeDecoder {
    state: CodecState = "unconfigured";
    decodeQueueSize = 0;
    resets = 0;
    readonly init: AudioDecoderInit;

    constructor(init: AudioDecoderInit) {
      this.init = init;

      decoders.push(this);
    }
    configure() {
      this.state = "configured";
    }
    decode(chunk: EncodedAudioChunk) {
      this.output(chunk.timestamp);
    }
    output(timestamp: number) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
      this.init.output({
        timestamp,
        numberOfChannels: 2,
        numberOfFrames: 960,
        sampleRate: 48_000,
        copyTo: () => {},
        close() {
          dataCloses++;
        },
      } as unknown as AudioData);
    }
    reset() {
      this.resets++;
      this.state = "unconfigured";
    }
    close() {
      this.state = "closed";
    }
  }
  const context = {
    currentTime: 1,
    state: "running",
    destination: {},
    createGain: () => ({
      gain: {
        setTargetAtTime(value: number) {
          gain = value;
        },
      },
      connect: () => {},
      disconnect() {
        gainDisconnected = true;
      },
    }),
    createBuffer: () => ({ getChannelData: () => new Float32Array(960) }),
    createBufferSource() {
      const source = { when: 0, stopped: false, disconnected: false };
      sources.push(source);
      return {
        buffer: null,
        connect: () => {},
        start(when: number) {
          source.when = when;
        },
        stop() {
          source.stopped = true;
        },
        disconnect() {
          source.disconnected = true;
        },
      };
    },
    close() {
      contextCloses++;
      this.state = "closed";
      return Promise.resolve();
    },
  };
  const errors: Error[] = [];
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
    globalThis.AudioDecoder = FakeDecoder as unknown as typeof AudioDecoder;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-extraneous-class -- the fake class implements only the members this test uses
    globalThis.EncodedAudioChunk = class {
      constructor(init: EncodedAudioChunkInit) {
        Object.assign(this, init);
      }
    } as unknown as typeof EncodedAudioChunk;
    const player = new PovAudioPlayer(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
      context as unknown as AudioContext,
      0.8,
      (error) => {
        errors.push(error);
      },
    );
    const decoder = decoders[0];
    assert.ok(decoder);
    player.accept([packet(0n), packet(20_000n)]);
    assert.deepEqual(
      sources.map((source) => source.when),
      [1.04, 1.06],
    );
    assert.equal(dataCloses, 2);
    player.volume(0.3);
    assert.equal(gain, 0.3);
    context.currentTime = 4;
    player.accept([packet(40_000n)]);
    assert.ok(sources[0]?.stopped && sources[1]?.stopped);
    assert.equal(sources[2]?.when, 4.04);
    decoder.decodeQueueSize = 9;
    player.accept([packet(60_000n)]);
    assert.equal(decoder.resets, 1);
    assert.ok(sources[2].stopped);
    player.reset();
    assert.ok(sources.every((source) => source.stopped && source.disconnected));
    player.accept([packet(0n)]);
    assert.equal(sources.length, 5);
    player.close();
    player.close();
    assert.equal(contextCloses, 1);
    assert.equal(decoder.state, "closed");
    assert.ok(gainDisconnected);
    assert.ok(sources.every((source) => source.stopped && source.disconnected));
    const closedCount = dataCloses;
    decoder.output(80_000);
    assert.equal(dataCloses, closedCount + 1);
    assert.equal(sources.length, 5);
    assert.deepEqual(errors, []);
  } finally {
    globalThis.AudioDecoder = originalDecoder;
    globalThis.EncodedAudioChunk = originalChunk;
  }
});

effectTest(
  "cancelling unmute closes an audio context while browser resume is pending",
  () => {
    const originalContext = globalThis.AudioContext;
    const originalDecoder = globalThis.AudioDecoder;
    let closes = 0;
    class PendingContext {
      state = "suspended";
      resume() {
        return hang<undefined>();
      }
      close() {
        closes++;
        this.state = "closed";
        return Promise.resolve();
      }
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
    globalThis.AudioContext = PendingContext as unknown as typeof AudioContext;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-extraneous-class -- the fake class implements only the members this test uses
    globalThis.AudioDecoder = class {} as unknown as typeof AudioDecoder;
    return Effect.gen(function* () {
      const pending = yield* Effect.forkChild(
        PovAudioPlayer.start(0.8, () => {}),
        { startImmediately: true },
      );
      const exit = yield* Fiber.interrupt(pending).pipe(
        Effect.andThen(Fiber.await(pending)),
      );
      assert.ok(Exit.hasInterrupts(exit));
      assert.equal(closes, 1);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          globalThis.AudioContext = originalContext;
          globalThis.AudioDecoder = originalDecoder;
        }),
      ),
    );
  },
);

effectTest(
  "cancelling one pending unmute leaves another pending unmute running",
  () => {
    const originalContext = globalThis.AudioContext;
    const originalDecoder = globalThis.AudioDecoder;
    const contexts: PendingContext[] = [];
    class PendingContext {
      state = "suspended";
      constructor() {
        contexts.push(this);
      }
      resume() {
        return hang<undefined>();
      }
      close() {
        this.state = "closed";
        return Promise.resolve();
      }
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
    globalThis.AudioContext = PendingContext as unknown as typeof AudioContext;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-extraneous-class -- the fake class implements only the members this test uses
    globalThis.AudioDecoder = class {} as unknown as typeof AudioDecoder;
    return Effect.gen(function* () {
      const first = yield* Effect.forkChild(
        PovAudioPlayer.start(0.8, () => {}),
        { startImmediately: true },
      );
      const second = yield* Effect.forkChild(
        PovAudioPlayer.start(0.8, () => {}),
        { startImmediately: true },
      );
      yield* Fiber.interrupt(first);
      assert.deepEqual(
        contexts.map((context) => context.state),
        ["closed", "suspended"],
      );
      yield* Fiber.interrupt(second);
      assert.equal(contexts[1]?.state, "closed");
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          globalThis.AudioContext = originalContext;
          globalThis.AudioDecoder = originalDecoder;
        }),
      ),
    );
  },
);
