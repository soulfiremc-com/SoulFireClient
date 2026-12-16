import { create } from "@bufbuild/protobuf";
import { ConnectError, createRouterTransport } from "@connectrpc/connect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import { TransportContext } from "@/components/providers/transport-context";
import {
  type CommandRequest,
  CommandScopeSchema,
  CommandService,
} from "@/generated/soulfire/command_pb";
import {
  encodeTerminalInteraction as marker,
  type TerminalClick,
} from "@/lib/terminal-interactions";
import { toTerminalLine } from "@/stores/terminal-log-store";
import CommandInput from "./command-input";
import { TerminalView } from "./terminal";
import { assert } from "chai";
import { Effect } from "effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";

const copyToken = "terminal-test-token-not-a-secret";
const commands = fn<(request: CommandRequest) => void>();
const copy = fn((_text: string) => runStoryEffect(Effect.void));
const open = fn();
const scope = create(CommandScopeSchema, {
  scope: { case: "bot", value: { instanceId: "instance-1", botId: "bot-1" } },
});
const span = (text: string, click: TerminalClick, hover?: string) =>
  marker({ click, hover }) + text + marker(null);
const entries = [
  toTerminalLine({
    id: "run",
    personal: true,
    terminalInteractions: true,
    message: span(
      "Run help",
      { action: "run_command", value: "help" },
      "Show available commands",
    ),
  }),
  toTerminalLine({
    id: "suggest",
    personal: true,
    terminalInteractions: true,
    message: span("Insert status", {
      action: "suggest_command",
      value: "status",
    }),
  }),
  toTerminalLine({
    id: "copy",
    personal: true,
    terminalInteractions: true,
    message: span("Copy text", {
      action: "copy_to_clipboard",
      value: "Héllo 🌍",
    }),
  }),
  toTerminalLine({
    id: "token",
    personal: true,
    terminalInteractions: true,
    message: span("Copy token", {
      action: "copy_to_clipboard",
      value: copyToken,
    }),
  }),
  toTerminalLine({
    id: "url",
    personal: true,
    terminalInteractions: true,
    message: span("Open website", {
      action: "open_url",
      value: "https://soulfiremc.com",
    }),
  }),
  toTerminalLine({
    id: "fail",
    personal: true,
    terminalInteractions: true,
    message: span("Run failure", { action: "run_command", value: "fail" }),
  }),
  toTerminalLine({
    id: "untrusted",
    personal: false,
    terminalInteractions: true,
    message: span("Untrusted chat", { action: "run_command", value: "stop" }),
  }),
];

function Example({
  readOnly = false,
  history = false,
}: {
  readOnly?: boolean;
  history?: boolean;
}) {
  const [narrow, setNarrow] = useState(false);
  const logs = history
    ? [
        ...Array.from({ length: 60 }, (_, id) =>
          toTerminalLine({
            id: `history-${id}`,
            message: `Log ${id}`,
            personal: false,
          }),
        ),
        toTerminalLine({
          id: "wrapped",
          personal: true,
          terminalInteractions: true,
          message: span(
            `Wrapped ${"界é ".repeat(60)}`,
            { action: "run_command", value: "wrapped" },
            "Wrapped command",
          ),
        }),
        ...entries,
        ...Array.from({ length: 60 }, (_, id) =>
          toTerminalLine({
            id: `tail-${id}`,
            message: `Tail ${id}`,
            personal: false,
          }),
        ),
      ]
    : entries;
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [transport] = useState(() =>
    createRouterTransport((router) => {
      router.service(CommandService, {
        executeCommand: (request) => {
          commands(request);
          if (request.command === "fail")
            return runStoryEffect(
              Effect.fail(new ConnectError("Command rejected")),
            );
          return { code: 1 };
        },
        tabCompleteCommand: (request) => ({
          suggestions:
            request.command === "status"
              ? [
                  {
                    suggestion: "status-detail",
                    tooltip: "Show detailed status",
                  },
                ]
              : [],
        }),
      });
    }),
  );
  return (
    <TransportContext value={transport}>
      {history && (
        <button
          type="button"
          onClick={() => {
            setNarrow((value) => !value);
          }}
        >
          Resize terminal
        </button>
      )}
      <div className={narrow ? "w-80" : "w-full"}>
        <TerminalView entries={logs} theme="mocha">
          {!readOnly && <CommandInput scope={scope} />}
        </TerminalView>
      </div>
    </TransportContext>
  );
}

const meta = {
  title: "Terminal/Interactions",
  component: Example,
  beforeEach: () => {
    commands.mockClear();
    copy.mockClear();
    open.mockClear();
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const originalOpen = window.open;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    window.open = open;
    return () => {
      window.open = originalOpen;
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    };
  },
} satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const HoverAndKeyboardActions: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    const run = yield* perform(() =>
      canvas.findByRole("button", { name: /Run help/u }),
    );
    yield* perform(() => userEvent.type(canvas.getByRole("combobox"), "draft"));
    run.focus();
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() =>
      expect(tooltip).toHaveTextContent("Show available commands"),
    );
    yield* perform(() => expect(commands).not.toHaveBeenCalled());
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() => expect(commands).toHaveBeenCalledTimes(1)),
    );
    yield* perform(() =>
      expect(commands.mock.calls[0]?.[0].scope).toEqual(scope),
    );
    yield* perform(() =>
      expect(commands.mock.calls[0]?.[0].command).toBe("help"),
    );
    yield* perform(() =>
      expect(canvas.getByRole("combobox")).toHaveValue("draft"),
    );
    yield* perform(() => expect(run).toHaveFocus());
    canvas.getByRole("button", { name: /Insert status/u }).focus();
    yield* perform(() => userEvent.keyboard(" "));
    yield* perform(() => expect(canvas.getByRole("combobox")).toHaveFocus());
    yield* perform(() =>
      expect(canvas.getByRole("combobox")).toHaveValue("status"),
    );
    canvas.getByRole("button", { name: /Copy text/u }).focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(copy).toHaveBeenCalledWith("Héllo 🌍"));
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: /Copy text/u })).toHaveFocus(),
    );
    canvas.getByRole("button", { name: /Open website/u }).focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      expect(open).toHaveBeenCalledWith(
        "https://soulfiremc.com",
        "_blank",
        "noopener,noreferrer",
      ),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: /Open website/u }),
      ).toHaveFocus(),
    );
    canvas.getByRole("button", { name: /Run failure/u }).focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(document.body).getByText(/Command rejected/u),
        ).toBeVisible(),
      ),
    );
    yield* perform(() =>
      expect(canvas.getByRole("combobox")).toHaveValue("status"),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: /Untrusted chat/u }),
      ).not.toBeInTheDocument(),
    );
  }),
};

export const PointerActionsAndSelection: Story = {
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    const run = yield* perform(() =>
      canvas.findByRole("button", { name: /Run help/u }),
    );
    const host = canvasElement.querySelector<HTMLElement>(
      "[data-terminal-viewport]",
    );
    assert.exists(
      host,
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    const rect = run.getBoundingClientRect();
    const coords = {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    yield* perform(() => userEvent.pointer({ target: host, coords }));
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() =>
      expect(tooltip).toHaveTextContent("Show available commands"),
    );
    yield* perform(() => expect(commands).not.toHaveBeenCalled());
    // The hover cursor must not replace the classes that wterm styles with.
    yield* perform(() => expect(getComputedStyle(host).cursor).toBe("pointer"));
    yield* perform(() => expect(host).toHaveClass("wterm"));
    yield* perform(() =>
      userEvent.pointer({ target: host, coords, keys: "[MouseLeft]" }),
    );
    yield* perform(() =>
      waitFor(() => expect(commands).toHaveBeenCalledTimes(1)),
    );
    // Selecting log text must prevent command activation, even over the same span.
    const text = Array.from(host.querySelectorAll(".term-row")).find((row) =>
      row.textContent.startsWith("Run help"),
    );
    assert.exists(
      text,
      "Expected Array.from(host.querySelectorAll(.term-row)).find((row) =... to exist",
    );
    const range = document.createRange();
    range.selectNodeContents(text);
    globalThis.getSelection()?.removeAllRanges();
    globalThis.getSelection()?.addRange(range);
    host.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, ...coords }),
    );
    host.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 1, ...coords }),
    );
    yield* perform(() => expect(commands).toHaveBeenCalledTimes(1));
    globalThis.getSelection()?.removeAllRanges();
    yield* perform(() => userEvent.keyboard("{Control>}"));
    yield* perform(() =>
      userEvent.pointer({ target: host, coords, keys: "[MouseLeft]" }),
    );
    yield* perform(() => userEvent.keyboard("{/Control}"));
    yield* perform(() => expect(commands).toHaveBeenCalledTimes(1));
  }),
};

export const ReadOnlyTerminal: Story = {
  args: { readOnly: true },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const run = yield* perform(() =>
      canvas.findByRole("button", { name: /Run help/u }),
    );
    run.focus();
    yield* perform(() => expect(run).toHaveAttribute("aria-disabled", "true"));
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() =>
      expect(tooltip).toHaveTextContent("Command input is unavailable"),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(commands).not.toHaveBeenCalled());
  }),
};

export const HistoryWrapAndResize: Story = {
  args: { history: true },
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    const host = canvasElement.querySelector<HTMLElement>(
      "[data-terminal-viewport]",
    );
    assert.exists(
      host,
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    yield* perform(() =>
      waitFor(() =>
        expect(host.scrollHeight).toBeGreaterThan(host.clientHeight),
      ),
    );
    const reveal = () => {
      const height = Number.parseFloat(
        getComputedStyle(host).getPropertyValue("--term-row-height"),
      );
      host.scrollTop = 60 * height;
      host.dispatchEvent(new Event("scroll"));
    };
    reveal();
    const wrapped = yield* perform(() =>
      canvas.findAllByRole("button", {
        name: /Run command: wrapped/u,
      }),
    );
    yield* perform(() => expect(wrapped.length).toBeGreaterThan(1));
    const secondPart = yield* Effect.fromNullishOr(wrapped[1]).pipe(
      Effect.mapError(() =>
        StoryError.make({ message: "The wrapped command has no second part" }),
      ),
    );
    secondPart.focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() => expect(commands).toHaveBeenCalledTimes(1)),
    );
    yield* perform(() =>
      expect(commands.mock.calls[0]?.[0].command).toBe("wrapped"),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Resize terminal" })),
    );
    yield* perform(() =>
      waitFor(() => expect(host.clientWidth).toBeLessThan(400)),
    );
    reveal();
    yield* perform(() =>
      waitFor(() =>
        expect(
          canvas.getAllByRole("button", { name: /Run command: wrapped/u })
            .length,
        ).toBeGreaterThan(wrapped.length),
      ),
    );
    const next = yield* Effect.fromNullishOr(
      canvas.getAllByRole("button", {
        name: /Run command: wrapped/u,
      })[1],
    ).pipe(
      Effect.mapError(() =>
        StoryError.make({ message: "The resized command has no second part" }),
      ),
    );
    const rect = next.getBoundingClientRect();
    yield* perform(() =>
      userEvent.pointer({
        target: host,
        coords: {
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        },
        keys: "[MouseLeft]",
      }),
    );
    yield* perform(() =>
      waitFor(() => expect(commands).toHaveBeenCalledTimes(2)),
    );
    yield* perform(() =>
      expect(commands.mock.calls[1]?.[0].command).toBe("wrapped"),
    );
    host.scrollTop = host.scrollHeight;
    host.dispatchEvent(new Event("scroll"));
    yield* perform(() =>
      waitFor(() =>
        expect(
          canvas.queryByRole("button", { name: /Run command: wrapped/u }),
        ).not.toBeInTheDocument(),
      ),
    );
  }),
};

export const SuggestionsFromBlurredDraft: Story = {
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    const suggest = yield* perform(() =>
      canvas.findByRole("button", {
        name: /Insert status/u,
      }),
    );
    const input = canvas.getByRole<HTMLInputElement>("combobox");
    yield* perform(() => userEvent.type(input, "older draft"));
    input.setSelectionRange(1, 1);
    suggest.focus();
    const host = canvasElement.querySelector<HTMLElement>(
      "[data-terminal-viewport]",
    );
    assert.exists(
      host,
      "Expected canvasElement.querySelector<HTMLElement>([data-terminal-v... to exist",
    );
    const rect = suggest.getBoundingClientRect();
    yield* perform(() =>
      userEvent.pointer({
        target: host,
        coords: {
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        },
        keys: "[MouseLeft]",
      }),
    );
    yield* perform(() => expect(input).toHaveFocus());
    yield* perform(() => expect(input).toHaveValue("status"));
    yield* perform(() => expect(input.selectionStart).toBe(6));
    yield* perform(() => expect(input.selectionEnd).toBe(6));
    const statusDetail = yield* perform(() =>
      canvas.findByRole("option", { name: /status-detail/u }),
    );
    yield* perform(() => expect(statusDetail).toBeVisible());
    yield* perform(() => expect(commands).not.toHaveBeenCalled());
  }),
};

export const IsolatedUrlWindow: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    const link = yield* perform(() =>
      canvas.findByRole("button", { name: /Open website/u }),
    );
    link.focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      expect(open).toHaveBeenCalledWith(
        "https://soulfiremc.com",
        "_blank",
        "noopener,noreferrer",
      ),
    );
    yield* perform(() => expect(link).toHaveFocus());
  }),
};

export const SensitiveCopyValue: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    const button = yield* perform(() =>
      canvas.findByRole("button", { name: /^Copy token/u }),
    );
    yield* perform(() =>
      expect(button).toHaveAccessibleName("Copy token. Copy to clipboard"),
    );
    button.focus();
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() =>
      expect(tooltip).toHaveTextContent("Copy to clipboard"),
    );
    yield* perform(() => expect(tooltip).not.toHaveTextContent(copyToken));
    yield* perform(() =>
      expect(document.body).not.toHaveTextContent(copyToken),
    );
    yield* perform(() => expect(copy).not.toHaveBeenCalled());
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() => expect(copy).toHaveBeenCalledWith(copyToken)),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(document.body).getByText("Copied to clipboard", {
            exact: true,
          }),
        ).toBeVisible(),
      ),
    );
    yield* perform(() =>
      expect(document.body).not.toHaveTextContent(copyToken),
    );
    yield* perform(() =>
      expect(button).toHaveAccessibleName("Copy token. Copy to clipboard"),
    );
  }),
};
