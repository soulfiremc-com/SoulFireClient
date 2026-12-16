import { forkApp } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { t } from "i18next";

import { Result, Effect, Exit, Number as Num, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";

/** Audio could not start. The message explains why to the user. */
export class PovAudioStartError extends TaggedFailure<
  PovAudioStartError,
  { readonly brand: unique symbol }
>()("PovAudioStartError", {
  message: Schema.String,
}) {}

const startFailure = (cause: unknown) =>
  PovAudioStartError.make({
    message: cause instanceof Error ? cause.message : String(cause),
  });

interface AudioPacket {
  data: Uint8Array;
  timestampUs: bigint;
}

const CONFIG: AudioDecoderConfig = {
  codec: "opus",
  sampleRate: 48_000,
  numberOfChannels: 2,
};

// Keep a short jitter buffer and discard stale sound after stalls or reconnects.
export class PovAudioPlayer {
  private readonly decoder: AudioDecoder;
  private readonly gain: GainNode;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private originTimestamp: number | undefined;
  private originTime = 0;
  private lastTimestamp = -1;
  private closed = false;

  /**
   * Starts audio playback. Run it in the click that turns audio on: it creates
   * and resumes the AudioContext before its first wait, as browsers require.
   * Interrupting it closes the AudioContext.
   */
  static start(volume: number, onError: (error: Error) => void) {
    return Effect.suspend(() => {
      if (
        typeof AudioDecoder === "undefined" ||
        typeof AudioContext === "undefined"
      )
        return Effect.fail(
          PovAudioStartError.make({
            message: t("instance:bots.pov.audioUnsupportedBrowser"),
          }),
        );
      // Resume inside the click handler, before awaiting codec support.
      const context = new AudioContext({
        latencyHint: "interactive",
        sampleRate: 48_000,
      });
      return Effect.gen(function* () {
        yield* Effect.tryPromise({
          try: () => context.resume(),
          catch: startFailure,
        });
        const support = yield* Effect.tryPromise({
          try: () => AudioDecoder.isConfigSupported(CONFIG),
          catch: startFailure,
        });
        if (!support.supported)
          return yield* PovAudioStartError.make({
            message: t("instance:bots.pov.audioDecodeUnsupported"),
          });
        if (context.state !== "running")
          return yield* PovAudioStartError.make({
            message: t("instance:bots.pov.audioBlocked"),
          });
        return new PovAudioPlayer(context, volume, onError);
      }).pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit) || context.state === "closed"
            ? Effect.void
            : externalCall(() => context.close()).pipe(
                Effect.catch(() =>
                  Effect.logDebug("Could not close the unused audio context"),
                ),
              ),
        ),
      );
    });
  }

  private readonly context: AudioContext;
  private readonly onError: (error: Error) => void;

  constructor(
    context: AudioContext,
    volume: number,
    onError: (error: Error) => void,
  ) {
    this.context = context;
    this.onError = onError;

    this.gain = context.createGain();
    this.gain.connect(context.destination);
    this.volume(volume);
    this.decoder = new AudioDecoder({
      output: (data) => {
        this.present(data);
      },
      error: (error) => {
        this.fail(error);
      },
    });
    this.decoder.configure(CONFIG);
  }

  volume(value: number) {
    if (!Number.isFinite(value)) return;
    this.gain.gain.setTargetAtTime(
      Num.clamp(value, { minimum: 0, maximum: 1 }),
      this.context.currentTime,
      0.01,
    );
  }

  accept(packets: readonly AudioPacket[]) {
    if (this.closed) return;
    const decoded = Result.try(() => {
      if (this.decoder.decodeQueueSize > 8) this.reset();
      for (const packet of packets.slice(-5)) {
        if (packet.data.length === 0 || packet.data.length > 4096) continue;
        this.decoder.decode(
          new EncodedAudioChunk({
            type: "key",
            timestamp: Number(packet.timestampUs),
            duration: 20_000,
            data: packet.data,
          }),
        );
      }
    });
    if (Result.isFailure(decoded)) {
      const error = decoded.failure;
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  reset() {
    if (this.closed) return;
    this.clearPlayback();
    this.decoder.reset();
    this.decoder.configure(CONFIG);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.clearPlayback();
    if (this.decoder.state !== "closed") this.decoder.close();
    this.gain.disconnect();
    forkApp(
      externalCall(() => this.context.close()).pipe(
        Effect.catch(() =>
          Effect.logDebug("Could not close the POV audio context"),
        ),
      ),
    );
  }

  private clearPlayback() {
    for (const source of this.sources) {
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
    this.originTimestamp = undefined;
    this.lastTimestamp = -1;
  }

  private present(data: AudioData) {
    const played = Result.try(() => {
      if (
        this.closed ||
        this.context.state !== "running" ||
        data.timestamp <= this.lastTimestamp
      )
        return;
      if (
        data.numberOfChannels !== 2 ||
        data.sampleRate !== 48_000 ||
        data.numberOfFrames > 4800
      ) {
        this.fail(new Error(t("instance:bots.pov.audioInvalidFrame")));
        return;
      }
      const now = this.context.currentTime;
      let when =
        this.originTimestamp === undefined
          ? now + 0.04
          : this.originTime +
            (data.timestamp - this.originTimestamp) / 1_000_000;
      if (
        this.originTimestamp === undefined ||
        when < now - 0.04 ||
        when > now + 0.15
      ) {
        this.clearPlayback();
        this.originTimestamp = data.timestamp;
        this.originTime = now + 0.04;
        when = this.originTime;
      }
      this.lastTimestamp = data.timestamp;
      const buffer = this.context.createBuffer(
        2,
        data.numberOfFrames,
        data.sampleRate,
      );
      for (let channel = 0; channel < 2; channel++)
        data.copyTo(buffer.getChannelData(channel), {
          planeIndex: channel,
          format: "f32-planar",
        });
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.gain);
      this.sources.add(source);
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- each buffer source has exactly one ended handler
      source.onended = () => {
        this.sources.delete(source);
        source.disconnect();
      };
      source.start(Math.max(now, when));
    });
    data.close();
    if (Result.isFailure(played)) {
      const error = played.failure;
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private fail(error: Error) {
    if (this.closed) return;
    this.close();
    this.onError(error);
  }
}
