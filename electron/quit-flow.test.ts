import assert from "node:assert/strict";
import { effectTest } from "@/tests/effect-test";
import { Effect } from "effect";
import { createQuitFlow } from "./quit-flow";

function setup() {
  const calls: string[] = [];
  let open = true;
  const flow = createQuitFlow({
    getWindow: () =>
      open
        ? {
            close: () => {
              calls.push("close");
            },
            isDestroyed: () => false,
          }
        : null,
    cleanup: Effect.sync(() => {
      calls.push("cleanup");
    }),
    quit: () => {
      calls.push("quit");
      // Electron emits before-quit again for each quit call.
      flow.beforeQuit();
    },
  });
  return {
    flow,
    calls,
    closeWindow: () => {
      open = false;
      flow.windowClosed();
    },
  };
}

effectTest(
  "quitting closes the window before cleanup and finishes after it closes",
  () =>
    Effect.gen(function* () {
      const { flow, calls, closeWindow } = setup();
      assert.equal(flow.beforeQuit(), true);
      assert.deepEqual(calls, ["close"]);

      closeWindow();
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.deepEqual(calls, ["close", "quit", "cleanup", "quit"]);
      assert.equal(flow.beforeQuit(), false);
    }),
);

effectTest("staying on the page cancels the quit without cleanup", () =>
  Effect.gen(function* () {
    const { flow, calls, closeWindow } = setup();
    flow.beforeQuit();
    flow.closeCancelled();
    yield* Effect.yieldNow;
    assert.deepEqual(calls, ["close"]);

    // A later plain window close, for example on macOS, does not quit.
    closeWindow();
    yield* Effect.yieldNow;
    assert.deepEqual(calls, ["close"]);
  }),
);

effectTest(
  "an update installs only after the window closes and cleanup finishes",
  () =>
    Effect.gen(function* () {
      const { flow, calls, closeWindow } = setup();
      flow.quitWith(() => {
        calls.push("install");
      });
      assert.deepEqual(calls, ["quit", "close"]);
      assert.equal(flow.isQuitting(), false);

      closeWindow();
      assert.equal(flow.isQuitting(), true);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.deepEqual(calls, ["quit", "close", "quit", "cleanup", "install"]);
    }),
);

effectTest("staying on the page cancels a pending update install", () =>
  Effect.gen(function* () {
    const { flow, calls, closeWindow } = setup();
    flow.quitWith(() => {
      calls.push("install");
    });
    flow.closeCancelled();

    // A later normal quit must not install the update.
    flow.beforeQuit();
    closeWindow();
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    assert.deepEqual(calls, [
      "quit",
      "close",
      "close",
      "quit",
      "cleanup",
      "quit",
    ]);
  }),
);
