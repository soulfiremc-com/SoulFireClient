import { expect } from "bun:test";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { effectTest } from "@/tests/effect-test.ts";
import { povDisplayFpsAtom } from "./pov-display.ts";

/** A window whose animation frames arrive every `frameMs` milliseconds. */
function fakeWindow(frameMs: number, hidden = false) {
  let now = 0;
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  return {
    document: { hidden },
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      const id = nextId++;
      frames.set(id, callback);
      queueMicrotask(() => {
        const frame = frames.get(id);
        if (!frame) return;
        frames.delete(id);
        now += frameMs;
        frame(now);
      });
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      frames.delete(id);
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
}

effectTest("the display rate is the nearest common refresh rate", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    const atom = povDisplayFpsAtom(fakeWindow(1000 / 144));
    const unmount = registry.mount(atom);
    yield* Effect.sleep("10 millis");
    expect(AsyncResult.getOrElse(registry.get(atom), () => 0)).toBe(120);
    unmount();

    const sixty = povDisplayFpsAtom(fakeWindow(1000 / 59.94));
    registry.mount(sixty);
    yield* Effect.sleep("10 millis");
    expect(AsyncResult.getOrElse(registry.get(sixty), () => 0)).toBe(60);
  }),
);

effectTest("a hidden page is not measured", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    const atom = povDisplayFpsAtom(fakeWindow(1000 / 60, true));
    registry.mount(atom);
    yield* Effect.sleep("10 millis");
    expect(AsyncResult.isSuccess(registry.get(atom))).toBe(false);
  }),
);

effectTest("a window is never inspected to find its atom", () =>
  Effect.gen(function* () {
    // Like a real browser window, this one must not be walked by structure:
    // a structural hash reads all its keys, which freezes the page.
    const win = new Proxy(fakeWindow(1000 / 60), {
      ownKeys: () => {
        // oxlint-disable-next-line effect-native/no-throw -- The proxy trap must fail on any attempt to enumerate the window.
        throw new Error("the window was inspected");
      },
    });
    const atom = povDisplayFpsAtom(win);
    expect(povDisplayFpsAtom(win)).toBe(atom);
    const registry = AtomRegistry.make();
    registry.mount(atom);
    yield* Effect.sleep("10 millis");
    expect(AsyncResult.getOrElse(registry.get(atom), () => 0)).toBe(60);
  }),
);
