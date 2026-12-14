import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import { Button } from "@/components/ui/button";
import { toTerminalLine } from "@/stores/terminal-log-store";
import { TerminalView } from "./terminal";
import { assertDefined } from "@/lib/assert-defined";
import { Effect } from "effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect } from "@/stories-support/run-story-effect";

const writeClipboard = fn((_text: string) => runStoryEffect(Effect.void));
const uploadLog = fn((_body: BodyInit | null | undefined) =>
  runStoryEffect(
    Effect.sync(() =>
      Response.json({ success: true, url: "https://mclo.gs/test-log" }),
    ),
  ),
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
    globalThis.fetch = (input, init) =>
      runStoryEffect(
        Effect.gen(function* () {
          const url = input instanceof Request ? input.url : input.toString();
          if (url !== "https://api.mclo.gs/1/log")
            return yield* Effect.die(new Error(`Unexpected request: ${url}`));
          return yield* perform(() => uploadLog(init?.body));
        }),
      );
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
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    const host = assertDefined(
      canvasElement.querySelector<HTMLElement>("[data-terminal-viewport]"),
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    // Allow the terminal's WASM core to initialize alongside other stories.
    yield* perform(() =>
      waitFor(() => expect(host).toHaveTextContent("Last log"), {
        timeout: 5000,
      }),
    );
    yield* perform(() =>
      waitFor(() => expect(host.scrollTop).toBeGreaterThan(0)),
    );
    host.scrollTop = 300;
    host.dispatchEvent(new Event("scroll"));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Append" })),
    );
    yield* perform(() =>
      waitFor(() => expect(host.scrollTop).toBeCloseTo(300, 0)),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Trim" })),
    );
    yield* perform(() =>
      waitFor(() => expect(host.scrollTop).toBeLessThan(300)),
    );
    yield* perform(() => expect(host.scrollTop).toBeGreaterThan(270));
    host.scrollTop = host.scrollHeight;
    host.dispatchEvent(new Event("scroll"));
    yield* perform(() =>
      waitFor(() => expect(host).toHaveTextContent("New log")),
    );
    // The flavor changes the ANSI colors. The background follows the app theme.
    const background = getComputedStyle(host).backgroundColor;
    const pink = host.style.getPropertyValue("--term-color-5");
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Change theme" })),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(host.style.getPropertyValue("--term-color-5")).not.toBe(pink),
      ),
    );
    yield* perform(() =>
      expect(getComputedStyle(host).backgroundColor).toBe(background),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Resize" })),
    );
    yield* perform(() =>
      waitFor(() => expect(host.clientWidth).toBeLessThan(400)),
    );
    yield* perform(() =>
      waitFor(() => expect(host).toHaveTextContent("New log")),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Change scope" })),
    );
    yield* perform(() =>
      waitFor(() => expect(host).toHaveTextContent("Other scope")),
    );
    yield* perform(() => expect(host).not.toHaveTextContent("Last log"));
  }),
};

export const JumpToLatest: Story = {
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    const host = assertDefined(
      canvasElement.querySelector<HTMLElement>("[data-terminal-viewport]"),
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    yield* perform(() =>
      waitFor(() => expect(host).toHaveTextContent("Last log"), {
        timeout: 5000,
      }),
    );
    // Log text keeps a gap from the side of the panel.
    yield* perform(() =>
      expect(Number.parseFloat(getComputedStyle(host).paddingLeft)).toBe(12),
    );
    // Let the initial follow scroll settle at the end before scrolling away.
    let lastTop = -1;
    yield* perform(() =>
      waitFor(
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
      ),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: "Jump to latest" }),
      ).toBeNull(),
    );
    host.scrollTop = 100;
    host.dispatchEvent(new Event("scroll"));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Append" })),
    );
    const jump = yield* perform(() =>
      canvas.findByRole("button", { name: "Jump to latest" }),
    );
    // New output must not move a reader who scrolled away from the end.
    yield* perform(() =>
      waitFor(() => expect(host.scrollTop).toBeCloseTo(100, 0)),
    );
    // Jump only after the terminal has drawn the new row, as a reader would.
    yield* perform(() =>
      waitFor(() => expect(host).toHaveTextContent("New log")),
    );
    yield* perform(() => userEvent.click(jump));
    yield* perform(() =>
      waitFor(() =>
        expect(host.scrollTop + host.clientHeight).toBeGreaterThanOrEqual(
          host.scrollHeight - 1,
        ),
      ),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          canvas.queryByRole("button", { name: "Jump to latest" }),
        ).toBeNull(),
      ),
    );
    yield* perform(() => expect(host).toHaveClass("wterm"));
  }),
};

export const SelectAndCopy: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const host = assertDefined(
      canvasElement.querySelector<HTMLElement>("[data-terminal-viewport]"),
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    yield* perform(() =>
      waitFor(() => expect(host).toHaveTextContent("Last log")),
    );
    const input = assertDefined(
      host.querySelector("textarea"),
      "Expected host.querySelector(textarea) to exist",
    );
    yield* perform(() => expect(input).toHaveAttribute("readonly"));
    yield* perform(() => expect(input).not.toHaveFocus());
    input.focus();
    yield* perform(() => userEvent.keyboard("ignored input"));
    yield* perform(() => expect(host).not.toHaveTextContent("ignored input"));
    // The menu closes on any window blur or scroll, which parallel browser
    // tests can cause at any time. Repeat the gesture until the item runs.
    yield* perform(() =>
      waitFor(
        () =>
          runStoryEffect(
            Effect.gen(function* () {
              if (!host.classList.contains("term-select-all")) {
                input.focus();
                yield* perform(() =>
                  userEvent.keyboard("{Control>}a{/Control}"),
                );
              }
              yield* perform(() => expect(host).toHaveClass("term-select-all"));
              yield* perform(() =>
                userEvent.pointer({ target: host, keys: "[MouseRight]" }),
              );
              yield* perform(() =>
                userEvent.click(
                  within(document.body).getByRole("menuitem", {
                    name: "Copy to clipboard",
                  }),
                ),
              );
              yield* perform(() => expect(writeClipboard).toHaveBeenCalled());
            }),
          ),
        { interval: 250, timeout: 10_000 },
      ),
    );
    yield* perform(() =>
      expect(writeClipboard.mock.calls[0]?.[0]).toContain("Log 0\nLog 1"),
    );
    yield* perform(() =>
      expect(writeClipboard.mock.calls[0]?.[0]).toContain("Last log"),
    );
    yield* perform(() =>
      expect(writeClipboard.mock.calls[0]?.[0]).not.toContain("\u001B"),
    );
    yield* perform(() => userEvent.click(host));
    const lastLog = within(host).getByText("Last log");
    const selection = assertDefined(
      host.ownerDocument.getSelection(),
      "Expected host.ownerDocument.getSelection() to exist",
    );
    yield* perform(() =>
      waitFor(
        () =>
          runStoryEffect(
            Effect.gen(function* () {
              const range = host.ownerDocument.createRange();
              range.selectNodeContents(lastLog);
              selection.removeAllRanges();
              selection.addRange(range);
              yield* perform(() =>
                expect(selection.toString()).toBe("Last log"),
              );
              yield* perform(() =>
                userEvent.pointer({ target: lastLog, keys: "[MouseRight]" }),
              );
              yield* perform(() =>
                userEvent.click(
                  within(document.body).getByRole("menuitem", {
                    name: "Upload to mclo.gs",
                  }),
                ),
              );
              yield* perform(() => expect(uploadLog).toHaveBeenCalled());
            }),
          ),
        { interval: 250, timeout: 10_000 },
      ),
    );
    yield* perform(() =>
      expect(
        new URLSearchParams(uploadedBody(uploadLog.mock.calls[0]?.[0])).get(
          "content",
        ),
      ).toBe("Last log"),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(writeClipboard).toHaveBeenLastCalledWith(
          "https://mclo.gs/test-log",
        ),
      ),
    );
  }),
};

function uploadedBody(body: BodyInit | null | undefined): string {
  return body instanceof Uint8Array ? new TextDecoder().decode(body) : "";
}
