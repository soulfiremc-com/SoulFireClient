import { WTerm } from "@wterm/dom";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import {
  type CommandRequest,
  CommandScopeSchema,
  CommandService,
} from "@/generated/soulfire/command_pb";
import { TransportContext } from "@/components/providers/transport-context";
import CommandInput from "@/components/command-input";
import type { TerminalCommandHandler } from "@/components/terminal-command-context";
import { TerminalView } from "@/components/terminal";
import { toTerminalLine } from "@/stores/terminal-log-store";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import {
  encodeTerminalInteraction as marker,
  type TerminalLogContent,
} from "@/lib/terminal-interactions";
import { TerminalMessage } from "./terminal-message";
import { assert } from "chai";
import { Effect } from "effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";

const copy = fn((_value: string) => runStoryEffect(Effect.void));
const open = fn();
const command = fn<TerminalCommandHandler>();
const executedCommands = fn<(request: CommandRequest) => void>();
const secret = "terminal-fixture-token-not-a-secret";
const encoded = (
  text: string,
  action: "run_command" | "suggest_command" | "copy_to_clipboard" | "open_url",
  value: string,
) =>
  marker({ hover: `About ${text}`, click: { action, value } }) +
  text +
  marker(null);
const entry = {
  personal: true,
  terminalInteractions: true,
  message: `Ready: ${encoded("Help", "run_command", "help")} / ${encoded(
    "Suggest",
    "suggest_command",
    "status",
  )} / ${encoded("Copy token", "copy_to_clipboard", secret)} / ${encoded(
    "Website",
    "open_url",
    "https://soulfiremc.com",
  )} ${marker({ hover: "Plain hover text <b>" })}Details${marker(null)} done.`,
};

function Example({
  readOnly = false,
  value = entry,
}: {
  readOnly?: boolean;
  value?: TerminalLogContent;
}) {
  const [current, setCurrent] = useState(value);
  return (
    <>
      <div
        data-log-message
        className="w-80 font-mono text-xs break-all whitespace-pre-wrap select-text"
      >
        <TerminalMessage
          entry={current}
          onCommand={readOnly ? undefined : command}
        />
      </div>
      <button
        type="button"
        onClick={() => {
          setCurrent({ message: "Replaced" });
        }}
      >
        Replace message
      </button>
    </>
  );
}
const meta = {
  title: "Terminal/Plain message",
  component: Example,
  beforeEach: () => {
    copy.mockClear();
    open.mockClear();
    command.mockClear();
    executedCommands.mockClear();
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

export const TrustedActions: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    const help = canvas.getByRole("button", {
      name: "Help. Run command: help",
    });
    help.focus();
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() => expect(tooltip).toHaveTextContent("About Help"));
    yield* perform(() => expect(command).not.toHaveBeenCalled());
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      expect(command).toHaveBeenCalledWith("run_command", "help"),
    );
    yield* perform(() => expect(help).toHaveFocus());
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Suggest. Insert command: status" }),
      ),
    );
    yield* perform(() =>
      expect(command).toHaveBeenCalledWith("suggest_command", "status"),
    );
    const copyButton = canvas.getByRole("button", {
      name: "Copy token. Copy to clipboard",
    });
    yield* perform(() => userEvent.hover(copyButton));
    const copyTooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() => expect(copyTooltip).not.toHaveTextContent(secret));
    yield* perform(() => expect(document.body).not.toHaveTextContent(secret));
    yield* perform(() => expect(copy).not.toHaveBeenCalled());
    copyButton.focus();
    yield* perform(() => userEvent.keyboard(" "));
    yield* perform(() =>
      waitFor(() => expect(copy).toHaveBeenCalledWith(secret)),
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
    yield* perform(() => expect(document.body).not.toHaveTextContent(secret));
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", {
          name: "Website. Open: https://soulfiremc.com",
        }),
      ),
    );
    yield* perform(() =>
      expect(open).toHaveBeenCalledWith(
        "https://soulfiremc.com",
        "_blank",
        "noopener,noreferrer",
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Replace message" })),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: /Run command/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(canvas.getByText("Replaced")).toBeVisible());
  }),
};
export const ReadOnlyActions: Story = {
  args: { readOnly: true },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const help = canvas.getByRole("button", { name: /Help\. Run command/u });
    yield* perform(() => expect(help).toHaveAttribute("aria-disabled", "true"));
    help.focus();
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() =>
      expect(tooltip).toHaveTextContent("Command input is unavailable"),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(command).not.toHaveBeenCalled());
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: /Copy token/u })),
    );
    yield* perform(() => expect(copy).toHaveBeenCalledWith(secret));
  }),
};
export const UntrustedText: Story = {
  args: {
    value: {
      ...entry,
      personal: false,
      message: `${
        entry.message
      }<img src=x onerror=alert(1)>\u001B]8;;https://example.com\u001B\\literal\u001B]8;;\u001B\\`,
    },
  },
  play: storyPlay(function* ({ canvas, canvasElement }) {
    const message = canvasElement.querySelector("[data-log-message]");
    assert.exists(
      message,
      "Expected canvasElement.querySelector([data-log-message]) to exist",
    );
    yield* perform(() =>
      expect(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the story builds its own fixtures and route tree
        within(message as HTMLElement).queryByRole("button"),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(message).toHaveTextContent(
        "Ready: Help / Suggest / Copy token / Website Details done.<img src=x onerror=alert(1)>literal",
      ),
    );
    yield* perform(() => expect(message.querySelector("img")).toBeNull());
    yield* perform(() =>
      expect(canvas.queryByRole("link")).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(command).not.toHaveBeenCalled());
  }),
};
export const SelectionAndModifiers: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    const help = canvas.getByRole("button", { name: /Help\. Run command/u });
    yield* perform(() => userEvent.keyboard("{Control>}"));
    yield* perform(() => userEvent.click(help));
    yield* perform(() => userEvent.keyboard("{/Control}"));
    yield* perform(() => expect(command).not.toHaveBeenCalled());
    const range = document.createRange();
    range.selectNodeContents(help);
    globalThis.getSelection()?.removeAllRanges();
    globalThis.getSelection()?.addRange(range);
    help.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        clientX: 1,
        clientY: 1,
      }),
    );
    help.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        detail: 1,
        clientX: 1,
        clientY: 1,
      }),
    );
    yield* perform(() => expect(command).not.toHaveBeenCalled());
    globalThis.getSelection()?.removeAllRanges();
    yield* perform(() =>
      userEvent.pointer({
        target: help,
        coords: { clientX: 1, clientY: 1 },
        keys: "[MouseLeft>]",
      }),
    );
    yield* perform(() =>
      userEvent.pointer({
        target: help,
        coords: { clientX: 50, clientY: 1 },
        keys: "[/MouseLeft]",
      }),
    );
    yield* perform(() => expect(command).not.toHaveBeenCalled());
    help.focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(command).toHaveBeenCalledTimes(1));
  }),
};
export const WrappedUnicode: Story = {
  args: {
    value: {
      ...entry,
      message: `Before ${marker({
        hover: "Multiline tooltip",
      })}${"A界é ".repeat(80)}\nnext line${marker(null)} after`,
    },
  },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const text = canvasElement.querySelector<HTMLElement>(
      "[data-log-message] [tabindex]",
    );
    assert.exists(
      text,
      "Expected canvasElement.querySelector<HTMLElement>([data-log-messag... to exist",
    );
    text.focus();
    const tooltip = yield* perform(() =>
      within(document.body).findByRole("tooltip"),
    );
    yield* perform(() =>
      expect(tooltip).toHaveTextContent("Multiline tooltip"),
    );
    yield* perform(() =>
      expect(text.textContent).toContain(`${"A界é ".repeat(80)}\nnext line`),
    );
    yield* perform(() =>
      expect(text.getBoundingClientRect().width).toBeLessThanOrEqual(320),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(document.body).queryByRole("tooltip"),
        ).not.toBeInTheDocument(),
      ),
    );
  }),
};

export const WrappedAction: Story = {
  args: {
    value: {
      ...entry,
      message: `Before ${marker({
        hover: "Multiline action",
        click: { action: "copy_to_clipboard", value: secret },
      })}${"A界é ".repeat(80)}\nnext line${marker(null)} after`,
    },
  },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const text = canvasElement.querySelector<HTMLElement>(
      "[data-log-message] [data-slot=tooltip-trigger]",
    );
    assert.exists(
      text,
      "Expected canvasElement.querySelector<HTMLElement>([data-log-messag... to exist",
    );
    yield* perform(() =>
      expect(text.getBoundingClientRect().width).toBeLessThanOrEqual(320),
    );
    yield* perform(() =>
      expect(text.getBoundingClientRect().height).toBeGreaterThan(30),
    );
    yield* perform(() => userEvent.click(text));
    yield* perform(() => expect(copy).toHaveBeenCalledWith(secret));
  }),
};

export const WasmFailureFallback: Story = {
  beforeEach: () => {
    // oxlint-disable-next-line typescript/unbound-method -- the story restores this prototype method after replacing it
    const original = WTerm.prototype.init;
    WTerm.prototype.init = () =>
      StoryError.make({ message: "Fixture WASM unavailable" }).pipe(
        Effect.fail,
        runStoryEffect,
      );
    return () => {
      WTerm.prototype.init = original;
    };
  },
  render: () => (
    <TransportContext
      value={createRouterTransport((router) => {
        router.service(CommandService, {
          executeCommand: (request) => {
            executedCommands(request);
            return { code: 1 };
          },
          tabCompleteCommand: () => ({ suggestions: [] }),
        });
      })}
    >
      <TerminalView
        entries={[toTerminalLine({ ...entry, id: "fallback", level: "WARN" })]}
        theme="mocha"
      >
        <CommandInput
          scope={create(CommandScopeSchema, {
            scope: {
              case: "instance",
              value: { instanceId: "fixture-instance" },
            },
          })}
        />
      </TerminalView>
    </TransportContext>
  ),
  play: storyPlay(function* ({ canvas, userEvent }) {
    const help = yield* perform(() =>
      canvas.findByRole("button", {
        name: "Help. Run command: help",
      }),
    );
    yield* perform(() =>
      expect(canvas.getByText(/WARN Ready:/u)).toBeVisible(),
    );
    help.focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() => expect(executedCommands).toHaveBeenCalledTimes(1)),
    );
    yield* perform(() =>
      expect(executedCommands.mock.calls[0]?.[0].command).toBe("help"),
    );
    yield* perform(() =>
      expect(executedCommands.mock.calls[0]?.[0].scope?.scope).toMatchObject({
        case: "instance",
        value: { instanceId: "fixture-instance" },
      }),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Suggest. Insert command: status" }),
      ),
    );
    yield* perform(() =>
      expect(canvas.getByRole("combobox")).toHaveValue("status"),
    );
    yield* perform(() => expect(canvas.getByRole("combobox")).toHaveFocus());
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Copy token. Copy to clipboard" }),
      ),
    );
    yield* perform(() => expect(copy).toHaveBeenCalledWith(secret));
    yield* perform(() => expect(document.body).not.toHaveTextContent(secret));
  }),
};
