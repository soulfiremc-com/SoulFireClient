import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SoulFireDesktopApi } from "@/lib/desktop-api";
import { WindowControls } from "./window-titlebar";
import { Effect } from "effect";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

type WindowApi = SoulFireDesktopApi["window"];

function createWindowApi({ closed = false } = {}) {
  let maximized = false;
  let resized: (() => void) | null = null;
  const calls = { isMaximized: 0 };
  // A closed POV window rejects every call, like the Electron IPC bridge.
  const ensureOpen = closed
    ? Effect.fail(StoryError.make({ message: "POV window is closed" }))
    : Effect.void;
  const api: WindowApi = {
    close: () => runStoryEffect(ensureOpen),
    isMaximized: () =>
      runStoryEffect(
        Effect.gen(function* () {
          calls.isMaximized += 1;
          yield* ensureOpen;
          return maximized;
        }),
      ),
    maximize: () =>
      runStoryEffect(
        Effect.gen(function* () {
          yield* ensureOpen;
          maximized = true;
        }),
      ),
    minimize: () => runStoryEffect(ensureOpen),
    onResized: (callback) =>
      runStoryEffect(
        Effect.sync(() => {
          resized = callback;
          return () => {
            resized = null;
          };
        }),
      ),
    unmaximize: () =>
      runStoryEffect(
        Effect.gen(function* () {
          yield* ensureOpen;
          maximized = false;
        }),
      ),
  };
  return { api, calls, resize: () => resized?.() };
}

let openWindow = createWindowApi();
let closedWindow = createWindowApi({ closed: true });

const meta = {
  title: "Window/Controls",
  component: WindowControls,
} satisfies Meta<typeof WindowControls>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  beforeEach: () => {
    openWindow = createWindowApi();
    return undefined;
  },
  render: () => <WindowControls windowApi={openWindow.api} />,
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Maximize window" })),
    );
    const restore = yield* perform(() =>
      canvas.findByRole("button", { name: "Restore window" }),
    );
    yield* perform(() => expect(restore).toBeVisible());
  }),
};

// A POV popup can close while the controls still sync their state.
export const ClosedWindow: Story = {
  beforeEach: () => {
    closedWindow = createWindowApi({ closed: true });
    return undefined;
  },
  render: () => <WindowControls windowApi={closedWindow.api} />,
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      waitFor(() => expect(closedWindow.calls.isMaximized).toBe(1)),
    );
    closedWindow.resize();
    yield* perform(() =>
      waitFor(() => expect(closedWindow.calls.isMaximized).toBe(2)),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Maximize window" }),
      ).toBeVisible(),
    );
  }),
};
