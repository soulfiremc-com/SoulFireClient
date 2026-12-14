import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor, within } from "storybook/test";
import type { SoulFireDesktopApi } from "@/lib/desktop-api";
import { UpdateReadyPrompt } from "./update-ready-prompt";
import { Effect } from "effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect } from "@/stories-support/run-story-effect";

const installNow = fn(() => runStoryEffect(Effect.void));
let readyVersion: string | null = null;
// Each subscription gets its own listener, like Electron IPC listeners.
const listeners = new Set<(version: string) => void>();
const announce = (version: string) => {
  for (const listener of listeners) listener(version);
};

const meta = {
  title: "Desktop/Update ready prompt",
  component: UpdateReadyPrompt,
  beforeEach: () => {
    installNow.mockClear();
    listeners.clear();
    const original = globalThis.soulfireElectron;
    // Only the updates bridge is needed to render the prompt.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the story builds its own fixtures and route tree
    globalThis.soulfireElectron = {
      updates: {
        getReady: () => runStoryEffect(Effect.sync(() => readyVersion)),
        onReady: (callback: (version: string) => void) =>
          runStoryEffect(
            Effect.sync(() => {
              listeners.add(callback);
              return () => {
                listeners.delete(callback);
              };
            }),
          ),
        installNow,
      },
    } as unknown as SoulFireDesktopApi;
    return () => {
      globalThis.soulfireElectron = original;
      readyVersion = null;
    };
  },
} satisfies Meta<typeof UpdateReadyPrompt>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ReadyOnStart: Story = {
  beforeEach: () => {
    readyVersion = "2.11.0";
  },
  play: storyPlay(function* ({ userEvent }) {
    const body = within(document.body);
    // The toast animates in, so wait until it is visible.
    yield* perform(() =>
      waitFor(() =>
        expect(
          body.getByText("SoulFire 2.11.0 is ready to install"),
        ).toBeVisible(),
      ),
    );
    yield* perform(() =>
      expect(body.getByText(/Restarting stops running bots/u)).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(body.getByRole("button", { name: "Restart now" })),
    );
    yield* perform(() =>
      waitFor(() => expect(installNow).toHaveBeenCalledTimes(1)),
    );
  }),
};

export const ReadyLaterKeepsBotsRunning: Story = {
  play: storyPlay(function* ({ userEvent }) {
    const body = within(document.body);
    // Announce until the toast shows: an announcement can arrive before the
    // prompt or the toaster subscribes. The fixed toast ID keeps one toast.
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            announce("2.11.1");
            yield* perform(() =>
              expect(
                body.getByText("SoulFire 2.11.1 is ready to install"),
              ).toBeVisible(),
            );
          }),
        ),
      ),
    );
    yield* perform(() =>
      userEvent.click(body.getByRole("button", { name: "Later" })),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          body.queryByText("SoulFire 2.11.1 is ready to install"),
        ).not.toBeInTheDocument(),
      ),
    );
    yield* perform(() => expect(installNow).not.toHaveBeenCalled());
  }),
};
