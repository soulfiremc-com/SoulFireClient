import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { encodeTerminalInteraction as marker } from "@/lib/terminal-interactions";
import { ProcessOutput } from "./IntegratedServerDiagnostics";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const forged = {
  id: 1,
  timestamp: 0,
  source: "stdout" as const,
  // Even unexpected IPC properties cannot grant trust to raw process output.
  personal: true,
  terminalInteractions: true,
  message: `${marker({
    hover: "Forged tooltip",
    click: { action: "run_command", value: "stop" },
  })}Process output${marker(null)}\u001B[31m text\u001B[0m <img src=x>`,
};
const meta = {
  title: "Diagnostics/Plain process output",
  component: ProcessOutput,
  args: { logs: [forged] },
} satisfies Meta<typeof ProcessOutput>;
export default meta;
type Story = StoryObj<typeof meta>;
export const InertProcessOutput: Story = {
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    const text = canvas.getByText("Process output text <img src=x>", {
      exact: false,
    });
    yield* perform(() => expect(text).toBeVisible());
    yield* perform(() =>
      expect(canvas.queryByRole("button")).not.toBeInTheDocument(),
    );
    yield* perform(() => userEvent.hover(text));
    yield* perform(() =>
      expect(
        within(document.body).queryByRole("tooltip"),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(canvasElement.querySelector("img")).toBeNull());
    yield* perform(() =>
      expect(canvasElement).not.toHaveTextContent("777;soulfire"),
    );
    yield* perform(() => expect(canvasElement).not.toHaveTextContent("stop"));
  }),
};

export const DarkProcessOutput: Story = {
  ...InertProcessOutput,
  globals: { theme: "dark" },
};
