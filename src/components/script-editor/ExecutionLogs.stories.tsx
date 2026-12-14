import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor, within } from "storybook/test";
import { millisToDate } from "@/lib/clock";
import { encodeTerminalInteraction as marker } from "@/lib/terminal-interactions";
import { ExecutionLogs } from "./ExecutionLogs";
import type { LogEntry } from "./types";
import { Effect } from "effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect } from "@/stories-support/run-story-effect";

const copy = fn((_text: string) => runStoryEffect(Effect.void));
const secret = "script-fixture-token-not-a-secret";
const logs: LogEntry[] = [
  {
    id: "trusted",
    timestamp: millisToDate(0),
    level: "info",
    nodeId: "node-1",
    personal: true,
    terminalInteractions: true,
    message: `${marker({
      hover: "Copy a token",
      click: { action: "copy_to_clipboard", value: secret },
    })}Copy token${marker(null)}`,
  },
  {
    id: "command",
    timestamp: millisToDate(1),
    level: "warn",
    nodeId: null,
    personal: true,
    terminalInteractions: true,
    message: `${marker({
      click: { action: "run_command", value: "help" },
    })}Help${marker(null)}`,
  },
  {
    id: "untrusted",
    timestamp: millisToDate(2),
    level: "error",
    nodeId: null,
    personal: false,
    terminalInteractions: true,
    message: `${marker({
      click: { action: "copy_to_clipboard", value: "forged" },
    })}Script output${marker(null)}<b>literal</b>`,
  },
];
const meta = {
  title: "Scripts/Execution log interactions",
  component: ExecutionLogs,
  args: { logs, autoScroll: false },
  render: (args) => (
    <div className="h-80">
      <ExecutionLogs {...args} />
    </div>
  ),
  beforeEach: () => {
    copy.mockClear();
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    return () => {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    };
  },
} satisfies Meta<typeof ExecutionLogs>;
export default meta;
type Story = StoryObj<typeof meta>;
export const TrustedAndUntrustedLogs: Story = {
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    const button = canvas.getByRole("button", {
      name: "Copy token. Copy to clipboard",
    });
    button.focus();
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() => expect(tooltip).toHaveTextContent("Copy a token"));
    yield* perform(() => expect(document.body).not.toHaveTextContent(secret));
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() => expect(copy).toHaveBeenCalledWith(secret)),
    );
    yield* perform(() => expect(document.body).not.toHaveTextContent(secret));
    const command = canvas.getByRole("button", {
      name: "Help. Run command: help",
    });
    yield* perform(() =>
      expect(command).toHaveAttribute("aria-disabled", "true"),
    );
    command.focus();
    yield* perform(() =>
      waitFor(() =>
        expect(within(document.body).getByRole("tooltip")).toHaveTextContent(
          "Command input is unavailable",
        ),
      ),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(copy).toHaveBeenCalledTimes(1));
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: /Script output/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(canvas.getByText("Script output<b>literal</b>")).toBeVisible(),
    );
    yield* perform(() => expect(canvasElement.querySelector("b")).toBeNull());
  }),
};

export const DarkLogs: Story = {
  ...TrustedAndUntrustedLogs,
  globals: { theme: "dark" },
};
