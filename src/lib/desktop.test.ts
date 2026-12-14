import { describe, expect, test } from "bun:test";
import { desktop, formatShortcutForPlatform } from "@/lib/desktop";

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
  test("reports no update when the preload script has no update bridge", async () => {
    const previous = globalThis.soulfireElectron;
    // An older preload script exposes the bridge without `updates`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
    globalThis.soulfireElectron = {} as NonNullable<
      typeof globalThis.soulfireElectron
    >;
    try {
      expect(await desktop.updates.getReady()).toBeNull();
      const stop = await desktop.updates.onReady(() => {});
      expect(() => {
        stop();
      }).not.toThrow();
    } finally {
      globalThis.soulfireElectron = previous;
    }
  });
});

describe("desktop bridge calls", () => {
  test("reject instead of throwing when the desktop runtime is missing", async () => {
    let call: Promise<string> = Promise.resolve("");
    expect(() => {
      call = desktop.fs.readTextFile("settings.json");
    }).not.toThrow();
    const error = await call.catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(Error);
    expect(error).toHaveProperty(
      "message",
      "Electron desktop runtime is not available",
    );
  });
});
