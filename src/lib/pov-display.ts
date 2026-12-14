import { Number as Num, Effect } from "effect";
import { appManagedRuntime } from "@/lib/runtime.ts";
// Measure the display cadence rather than assuming a high-DPI screen is 60 Hz.
export function povDisplayFps(win: Window): Promise<number> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- use-pov-stream samples the display rate from a window timer in a React effect, outside any Effect runtime.
  return appManagedRuntime.runPromise(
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
            [30, 50, 60, 75, 90, 100, 120].reduce((closest, rate) =>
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
    }),
  );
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
