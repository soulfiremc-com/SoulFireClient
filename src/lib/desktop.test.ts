import assert from "node:assert/strict";
import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { desktop, formatShortcutForPlatform } from "@/lib/desktop";
import { effectTest } from "@/tests/effect-test";

describe("formatShortcutForPlatform", () => {
  test("keeps shortcuts unchanged outside macOS", () => {
    expect(formatShortcutForPlatform("Ctrl+K", false)).toBe("Ctrl+K");
    expect(formatShortcutForPlatform("Ctrl + Shift + Z", false)).toBe(
      "Ctrl + Shift + Z",
    );
  });

  test("joins macOS modifier symbols without separators", () => {
    expect(formatShortcutForPlatform("Ctrl+K", true)).toBe("⌘K");
    expect(formatShortcutForPlatform("Ctrl+1", true)).toBe("⌘1");
    expect(formatShortcutForPlatform("Shift + A", true)).toBe("⇧A");
  });

  test("orders macOS modifiers as Option, Shift, Command", () => {
    expect(formatShortcutForPlatform("Ctrl + Shift + Z", true)).toBe("⇧⌘Z");
    expect(formatShortcutForPlatform("Ctrl + Alt + G", true)).toBe("⌥⌘G");
    expect(formatShortcutForPlatform("Alt + Shift + H/V", true)).toBe("⌥⇧H/V");
  });

  test("leaves keys that are not shortcuts readable", () => {
    expect(formatShortcutForPlatform("Delete / Backspace / X", true)).toBe(
      "Delete / Backspace / X",
    );
    expect(formatShortcutForPlatform("Alt", true)).toBe("⌥");
  });
});

describe("desktop.updates", () => {
  effectTest(
    "reports no update when the preload script has no update bridge",
    () =>
      Effect.gen(function* () {
        const previous = globalThis.soulfireElectron;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            globalThis.soulfireElectron = previous;
          }),
        );
        // An older preload script exposes the bridge without `updates`.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
        globalThis.soulfireElectron = {} as NonNullable<
          typeof globalThis.soulfireElectron
        >;
        const ready = yield* Effect.promise(() => desktop.updates.getReady());
        expect(ready).toBeNull();
        const stop = yield* Effect.promise(() =>
          desktop.updates.onReady(() => {}),
        );
        expect(() => {
          stop();
        }).not.toThrow();
      }),
  );
});

describe("desktop bridge calls", () => {
  effectTest(
    "reject instead of throwing when the desktop runtime is missing",
    () =>
      Effect.gen(function* () {
        for (const invoke of [
          () => desktop.fs.readTextFile("settings.json"),
          () => desktop.cast.getState(),
          () => desktop.window.close(),
          () => desktop.pov.setCaptured(false),
        ]) {
          const call = invoke();
          expect(call).toBeInstanceOf(Promise);
          yield* Effect.promise(() =>
            assert.rejects(call, {
              name: "Error",
              message: "Electron desktop runtime is not available",
            }),
          );
        }
      }),
  );
});
