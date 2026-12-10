import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import { Button } from "@/components/ui/button";
import { toTerminalLine } from "@/stores/terminal-log-store";
import { TerminalView } from "./terminal";
import { assertDefined } from "@/lib/assert-defined";

const writeClipboard = fn(async (_text: string) => {});
const uploadLog = fn(async (_body: BodyInit | null | undefined) =>
  Response.json({ success: true, url: "https://mclo.gs/test-log" }),
);
const entries = Array.from({ length: 100 }, (_, id) =>
  toTerminalLine({
    id: String(id),
    message: id === 99 ? "\u001B[31mLast log\u001B[0m" : `Log ${id}`,
    personal: false,
  }),
);

function TerminalHarness() {
  const [logs, setLogs] = useState(entries);
  const [theme, setTheme] = useState("mocha");
  const [narrow, setNarrow] = useState(false);
  return (
    <div className={narrow ? "w-80" : "w-full"}>
      <div className="flex gap-2">
        <Button
          onClick={() => {
            setLogs((current) => [
              ...current,
              toTerminalLine({
                id: "new",
                message: "New log",
                personal: false,
              }),
            ]);
          }}
        >
          Append
        </Button>
        <Button
          onClick={() => {
            setLogs((current) => current.slice(1));
          }}
        >
          Trim
        </Button>
        <Button
          onClick={() => {
            setLogs([
              toTerminalLine({
                id: "scope",
                message: "Other scope",
                personal: false,
              }),
            ]);
          }}
        >
          Change scope
        </Button>
        <Button
          onClick={() => {
            setTheme("latte");
          }}
        >
          Change theme
        </Button>
        <Button
          onClick={() => {
            setNarrow((value) => !value);
          }}
        >
          Resize
        </Button>
      </div>
      <TerminalView entries={logs} theme={theme} />
    </div>
  );
}

const meta = {
  title: "Terminal/Log output",
  component: TerminalView,
  args: { entries, theme: "mocha" },
  render: () => <TerminalHarness />,
  beforeEach: () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const originalFetch = globalThis.fetch;
    writeClipboard.mockClear();
    uploadLog.mockClear();
    // The HTTP client keeps the first fetch it sees, so every story stub
    // forwards to the same shared mock.
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url !== "https://api.mclo.gs/1/log")
        throw new Error(`Unexpected request: ${url}`);
      return uploadLog(init?.body);
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: writeClipboard },
    });
    return () => {
      globalThis.fetch = originalFetch;
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    };
  },
} satisfies Meta<typeof TerminalView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ScrollAndReconcile: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    const host = assertDefined(
      canvasElement.querySelector<HTMLElement>("[data-terminal-viewport]"),
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    // Allow the terminal's WASM core to initialize alongside other stories.
    await waitFor(() => expect(host).toHaveTextContent("Last log"), {
      timeout: 5000,
    });
    await waitFor(() => expect(host.scrollTop).toBeGreaterThan(0));
    host.scrollTop = 300;
    host.dispatchEvent(new Event("scroll"));
    await userEvent.click(canvas.getByRole("button", { name: "Append" }));
    await waitFor(() => expect(host.scrollTop).toBeCloseTo(300, 0));
    await userEvent.click(canvas.getByRole("button", { name: "Trim" }));
    await waitFor(() => expect(host.scrollTop).toBeLessThan(300));
    await expect(host.scrollTop).toBeGreaterThan(270);
    host.scrollTop = host.scrollHeight;
    host.dispatchEvent(new Event("scroll"));
    await waitFor(() => expect(host).toHaveTextContent("New log"));
    // The flavor changes the ANSI colors. The background follows the app theme.
    const background = getComputedStyle(host).backgroundColor;
    const pink = host.style.getPropertyValue("--term-color-5");
    await userEvent.click(canvas.getByRole("button", { name: "Change theme" }));
    await waitFor(() =>
      expect(host.style.getPropertyValue("--term-color-5")).not.toBe(pink),
    );
    await expect(getComputedStyle(host).backgroundColor).toBe(background);
    await userEvent.click(canvas.getByRole("button", { name: "Resize" }));
    await waitFor(() => expect(host.clientWidth).toBeLessThan(400));
    await waitFor(() => expect(host).toHaveTextContent("New log"));
    await userEvent.click(canvas.getByRole("button", { name: "Change scope" }));
    await waitFor(() => expect(host).toHaveTextContent("Other scope"));
    await expect(host).not.toHaveTextContent("Last log");
  },
};

export const JumpToLatest: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    const host = assertDefined(
      canvasElement.querySelector<HTMLElement>("[data-terminal-viewport]"),
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    await waitFor(() => expect(host).toHaveTextContent("Last log"), {
      timeout: 5000,
    });
    // Log text keeps a gap from the side of the panel.
    await expect(Number.parseFloat(getComputedStyle(host).paddingLeft)).toBe(
      12,
    );
    // Let the initial follow scroll settle at the end before scrolling away.
    let lastTop = -1;
    await waitFor(
      () => {
        const top = host.scrollTop;
        const settled =
          top > 0 &&
          top === lastTop &&
          top + host.clientHeight >= host.scrollHeight - 1;
        lastTop = top;
        return expect(settled).toBe(true);
      },
      { interval: 100 },
    );
    await expect(
      canvas.queryByRole("button", { name: "Jump to latest" }),
    ).toBeNull();
    host.scrollTop = 100;
    host.dispatchEvent(new Event("scroll"));
    await userEvent.click(canvas.getByRole("button", { name: "Append" }));
    const jump = await canvas.findByRole("button", { name: "Jump to latest" });
    // New output must not move a reader who scrolled away from the end.
    await waitFor(() => expect(host.scrollTop).toBeCloseTo(100, 0));
    // Jump only after the terminal has drawn the new row, as a reader would.
    await waitFor(() => expect(host).toHaveTextContent("New log"));
    await userEvent.click(jump);
    await waitFor(() =>
      expect(host.scrollTop + host.clientHeight).toBeGreaterThanOrEqual(
        host.scrollHeight - 1,
      ),
    );
    await waitFor(() =>
      expect(
        canvas.queryByRole("button", { name: "Jump to latest" }),
      ).toBeNull(),
    );
    await expect(host).toHaveClass("wterm");
  },
};

export const SelectAndCopy: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const host = assertDefined(
      canvasElement.querySelector<HTMLElement>("[data-terminal-viewport]"),
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    await waitFor(() => expect(host).toHaveTextContent("Last log"));
    const input = assertDefined(
      host.querySelector("textarea"),
      "Expected host.querySelector(textarea) to exist",
    );
    await expect(input).toHaveAttribute("readonly");
    await expect(input).not.toHaveFocus();
    input.focus();
    await userEvent.keyboard("ignored input");
    await expect(host).not.toHaveTextContent("ignored input");
    // The menu closes on any window blur or scroll, which parallel browser
    // tests can cause at any time. Repeat the gesture until the item runs.
    await waitFor(
      async () => {
        if (!host.classList.contains("term-select-all")) {
          input.focus();
          await userEvent.keyboard("{Control>}a{/Control}");
        }
        await expect(host).toHaveClass("term-select-all");
        await userEvent.pointer({ target: host, keys: "[MouseRight]" });
        await userEvent.click(
          within(document.body).getByRole("menuitem", {
            name: "Copy to clipboard",
          }),
        );
        await expect(writeClipboard).toHaveBeenCalled();
      },
      { interval: 250, timeout: 10_000 },
    );
    await expect(writeClipboard.mock.calls[0]?.[0]).toContain("Log 0\nLog 1");
    await expect(writeClipboard.mock.calls[0]?.[0]).toContain("Last log");
    await expect(writeClipboard.mock.calls[0]?.[0]).not.toContain("\u001B");
    await userEvent.click(host);
    const lastLog = within(host).getByText("Last log");
    const selection = assertDefined(
      host.ownerDocument.getSelection(),
      "Expected host.ownerDocument.getSelection() to exist",
    );
    await waitFor(
      async () => {
        const range = host.ownerDocument.createRange();
        range.selectNodeContents(lastLog);
        selection.removeAllRanges();
        selection.addRange(range);
        await expect(selection.toString()).toBe("Last log");
        await userEvent.pointer({ target: lastLog, keys: "[MouseRight]" });
        await userEvent.click(
          within(document.body).getByRole("menuitem", {
            name: "Upload to mclo.gs",
          }),
        );
        await expect(uploadLog).toHaveBeenCalled();
      },
      { interval: 250, timeout: 10_000 },
    );
    await expect(
      new URLSearchParams(uploadedBody(uploadLog.mock.calls[0]?.[0])).get(
        "content",
      ),
    ).toBe("Last log");
    await waitFor(() =>
      expect(writeClipboard).toHaveBeenLastCalledWith(
        "https://mclo.gs/test-log",
      ),
    );
  },
};

function uploadedBody(body: BodyInit | null | undefined): string {
  return body instanceof Uint8Array ? new TextDecoder().decode(body) : "";
}
