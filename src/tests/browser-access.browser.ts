import { create } from "@bufbuild/protobuf";
import { PovFrameSchema } from "@/generated/soulfire/pov_pb";
import { PovPresenter } from "@/lib/pov-presenter";
import {
  COMMAND_HISTORY_KEY,
  commandHistoryKey,
  readCommandHistory,
  saveCommandHistory,
  clearCommandHistory,
} from "@/lib/command-history";
import { Effect, Result } from "effect";
import { toast } from "sonner";
import { assert, expect, onTestFinished, test, vi } from "vitest";
import { localStorageOrUndefined } from "@/lib/browser-storage";
import {
  hasCreatedFirstProject,
  markFirstProjectCreated,
} from "@/lib/first-project";
import { copyMinecraftText } from "@/lib/minecraft-client-actions";
import { beginPovTouch } from "@/lib/pov-touch-input";
import { readSidebarOpen, writeSidebarOpen } from "@/lib/sidebar-state";
import { runStoryEffect } from "@/stories-support/run-story-effect";

function isolatedWindow() {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "");
  document.body.append(frame);
  onTestFinished(() => {
    frame.remove();
  });
  const win = frame.contentWindow;
  assert.isNotNull(win);
  return win;
}

test("a sandboxed window denies storage before any method runs", () => {
  const win = isolatedWindow();
  const actual = Result.try(() => win.localStorage);
  assert(Result.isFailure(actual));
  expect(actual.failure).toMatchObject({ name: "SecurityError" });
  const storage = localStorageOrUndefined(win);
  expect(storage).toBeUndefined();
  expect(hasCreatedFirstProject(storage, "project")).toBe(true);
  markFirstProjectCreated(storage, "project");
  expect(readSidebarOpen(storage)).toBeNull();
  writeSidebarOpen(storage, true);
});

test("inaccessible clipboard permissions cannot fail the completed action", () => {
  const win = isolatedWindow();
  expect(() => win.navigator.clipboard).toThrow(DOMException);
  const error = vi.spyOn(toast, "error");
  onTestFinished(() => {
    error.mockRestore();
  });
  return runStoryEffect(
    Effect.gen(function* () {
      const result = yield* Effect.result(
        copyMinecraftText("Minecraft text", win),
      );
      expect(Result.isSuccess(result)).toBe(true);
      expect(error).toHaveBeenCalledOnce();
    }),
  );
});

test("touch input continues after the browser loses the pointer", () => {
  const target = document.createElement("canvas");
  document.body.append(target);
  onTestFinished(() => {
    target.remove();
  });
  expect(() => {
    target.setPointerCapture(991);
  }).toThrow(DOMException);
  const failures: unknown[] = [];
  expect(
    beginPovTouch(target, 991, (error) => {
      failures.push(error);
    }),
  ).toBe(true);
  expect(failures).toStrictEqual([]);
});

test("history remains optional when obtaining localStorage fails", () => {
  const win = isolatedWindow();
  const readStorage = () => win.localStorage;
  const storage = vi
    .spyOn(globalThis, "localStorage", "get")
    .mockImplementation(readStorage);
  onTestFinished(() => {
    storage.mockRestore();
  });
  expect(commandHistoryKey()).toBe(COMMAND_HISTORY_KEY);
  expect(readCommandHistory(COMMAND_HISTORY_KEY)).toStrictEqual([]);
  saveCommandHistory(COMMAND_HISTORY_KEY, ["help"]);
  clearCommandHistory();
  expect(storage).toHaveBeenCalled();
});

test("a closed video frame cannot displace the queued frame", () => {
  const frame = new VideoFrame(document.createElement("canvas"), {
    timestamp: 0,
  });
  const clone = vi.spyOn(frame, "clone");
  const cancel = vi.fn<(ticket: number) => void>();
  const presenter = new PovPresenter(
    vi.fn<() => void>(),
    () => 1,
    cancel,
    true,
    vi.fn<() => void>(),
  );
  presenter.present(frame, create(PovFrameSchema));
  const pending = clone.mock.results[0];
  assert(pending?.type === "return");
  const close = vi.spyOn(pending.value, "close");
  frame.close();
  expect(() => {
    presenter.present(frame, create(PovFrameSchema));
  }).toThrow(DOMException);
  expect(close).not.toHaveBeenCalled();
  presenter.reset();
  expect(cancel).toHaveBeenCalledWith(1);
  expect(close).toHaveBeenCalledOnce();
});
