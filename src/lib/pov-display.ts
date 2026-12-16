import { reduce } from "effect/Array";
import { Number as Num, Effect, Option, Schedule, Stream } from "effect";
import { Atom } from "effect/reactivity";

/** The members of a browser window that the display rate needs. */
interface DisplayWindow {
  readonly document: { readonly hidden: boolean };
  readonly requestAnimationFrame: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame: (handle: number) => void;
  readonly setTimeout: (handler: () => void, timeout: number) => number;
  readonly clearTimeout: (id: number) => void;
}

// Measure the display cadence rather than assuming a high-DPI screen is 60 Hz.
const measureDisplayFps = (win: DisplayWindow) =>
  Effect.callback<number>((resume) => {
    const intervals: number[] = [];
    let last = 0;
    let request = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      win.cancelAnimationFrame(request);
      win.clearTimeout(timeout);
      intervals.sort(Num.Order);
      const interval = intervals[Math.floor(intervals.length / 2)] ?? 16.67;
      const measured = Math.min(120, 1000 / interval);
      resume(
        Effect.succeed(
          reduce([50, 60, 75, 90, 100, 120], 30, (closest, rate) =>
            Math.abs(rate - measured) < Math.abs(closest - measured)
              ? rate
              : closest,
          ),
        ),
      );
    };
    const timeout = win.setTimeout(finish, 500);
    const sample = (now: number) => {
      if (done) return;
      if (last) intervals.push(now - last);
      last = now;
      if (intervals.length >= 12) finish();
      else request = win.requestAnimationFrame(sample);
    };
    request = win.requestAnimationFrame(sample);
    return Effect.sync(() => {
      done = true;
      win.cancelAnimationFrame(request);
      win.clearTimeout(timeout);
    });
  });

const displayFpsAtom = (win: DisplayWindow) =>
  Atom.make(
    Stream.fromEffectSchedule(
      Effect.suspend(() =>
        win.document.hidden
          ? Effect.succeedNone
          : measureDisplayFps(win).pipe(Effect.asSome),
      ),
      Schedule.fixed("5 seconds"),
    ).pipe(
      Stream.filter(Option.isSome),
      Stream.map((fps) => fps.value),
      Stream.changes,
    ),
  );

const noDisplayFpsAtom = Atom.make(Stream.empty);
// Keyed by identity. `Atom.family` hashes its keys by structure, and hashing a
// browser window walks its whole object graph, which freezes the page.
const displayFpsAtoms = new WeakMap<
  DisplayWindow,
  ReturnType<typeof displayFpsAtom>
>();

/**
 * The refresh rate of the display that shows a window. It is measured at once
 * and every 5 seconds while the page is visible, because the window can move
 * to another screen. Without a window it has no value.
 */
export function povDisplayFpsAtom(win: DisplayWindow | null) {
  if (win === null) return noDisplayFpsAtom;
  let atom = displayFpsAtoms.get(win);
  if (atom === undefined) {
    atom = displayFpsAtom(win);
    displayFpsAtoms.set(win, atom);
  }
  return atom;
}

const supported = (codec: string) =>
  Effect.tryPromise({
    try: () =>
      VideoDecoder.isConfigSupported({
        codec,
        optimizeForLatency: true,
      }),
    catch: () => undefined,
  }).pipe(
    Effect.map((support) => support.supported),
    Effect.orElseSucceed(() => false),
  );

export const povCodecs: Effect.Effect<string[]> = Effect.gen(function* () {
  const codecs: string[] = [];
  if (yield* supported("avc1.640034")) {
    if (
      localStorage.getItem("soulfire.pov.codec") === "av1" &&
      (yield* supported("av01.0.13M.08"))
    )
      codecs.push("av1");
    codecs.push("h264-high");
  }
  codecs.push("h264-baseline");
  return codecs;
});
