import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { ConnectionChoices } from "./connection-choices.tsx";
import { launcherFailure } from "@/lib/launcher-startup";
import { StartupFailureNotice, StartupProgress } from "./startup-status.tsx";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const meta = {
  title: "Launcher/Connection choices",
  component: ConnectionChoices,
  args: {
    demoMode: false,
    canRunLocally: true,
    savedServer: null,
    onContinueSaved: fn<() => void>(),
    onEnterDemo: fn<() => void>(),
    onRunLocally: fn<() => void>(),
    onConnectExisting: fn<() => void>(),
  },
} satisfies Meta<typeof ConnectionChoices>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = {
  play: storyPlay(function* ({ args, canvasElement }) {
    const canvas = within(canvasElement);
    // The SoulFire server stays distinct from the Minecraft server.
    yield* perform(() =>
      expect(
        canvas.getByText("Minecraft server (you pick it later)"),
      ).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: /Run on this computer/u }),
      ),
    );
    yield* perform(() => expect(args.onRunLocally).toHaveBeenCalled());
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: /Connect to a SoulFire server/u }),
      ),
    );
    yield* perform(() => expect(args.onConnectExisting).toHaveBeenCalled());
  }),
};

export const Web: Story = {
  args: { canRunLocally: false },
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    // The browser cannot run a server, so the choice leads to the desktop app.
    yield* perform(() =>
      expect(
        canvas.getByRole("link", { name: /Run on this computer/u }),
      ).toHaveAttribute(
        "href",
        expect.stringContaining("soulfiremc.com/docs/installation"),
      ),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: /Run on this computer/u }),
      ).toBeNull(),
    );
    yield* perform(() =>
      expect(canvas.getByRole("link", { name: /Try the demo/u })).toBeVisible(),
    );
  }),
};

export const DemoMode: Story = {
  args: { demoMode: true, canRunLocally: false },
  play: storyPlay(function* ({ args, canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: /Connect to a SoulFire server/u }),
      ).toBeDisabled(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: /Try the demo/u })),
    );
    yield* perform(() => expect(args.onEnterDemo).toHaveBeenCalled());
  }),
};

export const SavedServer: Story = {
  args: { savedServer: { address: "https://sf.example.test" } },
  play: storyPlay(function* ({ args, canvasElement }) {
    yield* perform(() =>
      userEvent.click(
        within(canvasElement).getByRole("button", {
          name: "Continue with https://sf.example.test",
        }),
      ),
    );
    yield* perform(() => expect(args.onContinueSaved).toHaveBeenCalled());
  }),
};

export const StartingUp: Story = {
  render: () => <StartupProgress stage="start" />,
  play: storyPlay(function* ({ canvasElement }) {
    const current = canvasElement.querySelector('[aria-current="step"]');
    yield* perform(() => expect(current).toHaveTextContent("Start the server"));
  }),
};

export const PortInUse: Story = {
  render: () => (
    <StartupFailureNotice
      failure={launcherFailure("run", "Could not bind to port")}
    />
  ),
  play: storyPlay(function* ({ canvasElement }) {
    yield* perform(() =>
      expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
        "Another program is using the server port",
      ),
    );
    yield* perform(() =>
      expect(
        within(canvasElement).getByRole("link", {
          name: "View steps for this error",
        }),
      ).toHaveAttribute(
        "href",
        "https://soulfiremc.com/docs/troubleshooting/launcher#port-in-use",
      ),
    );
  }),
};

export const UnknownFailure: Story = {
  render: () => (
    <StartupFailureNotice
      failure={launcherFailure("run", "Java exited with code 1")}
    />
  ),
  play: storyPlay(function* ({ canvasElement }) {
    yield* perform(() =>
      expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
        "The server stopped before it was ready",
      ),
    );
  }),
};
