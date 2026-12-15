import { runStoryEffect } from "@/stories-support/run-story-effect";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Effect } from "effect";
import { useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import { TransportContext } from "@/components/providers/transport-context";
import {
  CommandScopeSchema,
  CommandService,
} from "@/generated/soulfire/command_pb";
import { getCommandTokenRange } from "@/lib/command-token";
import { toTerminalLine } from "@/stores/terminal-log-store";
import CommandInput from "./command-input";
import { TerminalView } from "./terminal";
import { assertDefined } from "@/lib/assert-defined";
import { useRepeatingCall } from "@/hooks/use-repeating-call.ts";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const commands = fn();
const completions = fn();
let emitLog = () => {};
const scope = create(CommandScopeSchema, {
  scope: { case: "global", value: {} },
});
const rootCompletions = [
  { suggestion: "help", tooltip: "List available commands" },
  { suggestion: "history", tooltip: "Show recent commands" },
  { suggestion: "say", tooltip: "Send a message" },
  { suggestion: "status", tooltip: "Show bot status" },
];

function ShellPromptExample({ theme = "mocha" }: { theme?: string }) {
  const [entries, setEntries] = useState(() => [
    toTerminalLine({
      id: "ready",
      message: "Command interface ready.",
      level: "INFO",
      loggerName: "com.soulfiremc.server.Console",
      personal: false,
    }),
    toTerminalLine({
      id: "connected",
      message: "\u001B[32m3 bots connected\u001B[0m",
      level: "INFO",
      loggerName: "com.soulfiremc.server.BotManager",
      personal: false,
    }),
  ]);
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [transport] = useState(() => {
    let sequence = 0;
    const append = (message: string, personal = true) => {
      setEntries((current) => [
        ...current,
        toTerminalLine({ id: `fixture-${sequence++}`, message, personal }),
      ]);
    };
    emitLog = () => {
      append("INFO BotManager Connection healthy", false);
    };
    return createRouterTransport((router) => {
      router.service(CommandService, {
        tabCompleteCommand: (request) => {
          completions(request);
          if (request.command.startsWith("offline"))
            return runStoryEffect(
              Effect.fail(
                new ConnectError("Failed to fetch", Code.Unavailable),
              ),
            );
          const range = getCommandTokenRange(request.command, request.cursor);
          const prefix = request.command.slice(range.start, request.cursor);
          const candidates = request.command.startsWith("say ")
            ? [
                { suggestion: "Hello", tooltip: "A greeting" },
                { suggestion: "Howdy", tooltip: "An informal greeting" },
              ]
            : rootCompletions;
          return {
            suggestions: candidates.filter((candidate) =>
              candidate.suggestion.startsWith(prefix),
            ),
          };
        },
        executeCommand: (request) => {
          commands(request);
          if (request.command === "fail")
            return runStoryEffect(
              Effect.fail(new ConnectError("Command rejected")),
            );
          if (request.command === "position")
            return runStoryEffect(
              Effect.fail(
                new ConnectError(
                  'Cannot invoke "LocalPlayer.position()" because "com.soulfiremc.server.bot.BotConnection.minecraft().player" is null',
                  Code.Internal,
                ),
              ),
            );
          append(`> ${request.command}`);
          append(
            request.command === "status"
              ? "\u001B[32m3 bots online, 0 disconnected\u001B[0m"
              : request.command.startsWith("say ")
                ? "Message sent to 3 bots."
                : "Available commands: help, history, say, status",
          );
          return { code: 1 };
        },
      });
    });
  });
  useRepeatingCall(5000, () => {
    emitLog();
  });
  return (
    <div className="min-h-screen bg-background p-6">
      <TransportContext value={transport}>
        <TerminalView entries={entries} theme={theme}>
          <CommandInput scope={scope} />
        </TerminalView>
      </TransportContext>
    </div>
  );
}

const meta = {
  title: "Terminal/Shell prompt",
  component: ShellPromptExample,
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    commands.mockClear();
    completions.mockClear();
  },
} satisfies Meta<typeof ShellPromptExample>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Interactive: Story = {};

export const CompletionAndHistory: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const input = canvas.getByRole<HTMLInputElement>("combobox", {
      name: "Command",
    });
    yield* perform(() => userEvent.type(input, "h"));
    const firstOption = yield* perform(() =>
      canvas.findByRole("option", {
        name: "help List available commands",
      }),
    );
    const menu = canvas.getByRole("listbox");
    const lastOption = canvas.getByRole("option", {
      name: "history Show recent commands",
    });
    const menuBounds = menu.getBoundingClientRect();
    const firstBounds = firstOption.getBoundingClientRect();
    const lastBounds = lastOption.getBoundingClientRect();
    yield* perform(() =>
      expect(firstBounds.left - menuBounds.left).toBeCloseTo(4, 0),
    );
    yield* perform(() =>
      expect(menuBounds.right - firstBounds.right).toBeCloseTo(4, 0),
    );
    yield* perform(() =>
      expect(firstBounds.top - menuBounds.top).toBeCloseTo(4, 0),
    );
    yield* perform(() =>
      expect(menuBounds.bottom - lastBounds.bottom).toBeCloseTo(4, 0),
    );
    yield* perform(() => userEvent.keyboard("{Tab}"));
    yield* perform(() => expect(input).toHaveValue("help"));
    yield* perform(() => userEvent.keyboard("{Tab}"));
    yield* perform(() => expect(input).toHaveValue("history"));
    yield* perform(() => userEvent.keyboard("{Shift>}{Tab}{/Shift}"));
    yield* perform(() => expect(input).toHaveValue("help"));
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() =>
        expect(commands).toHaveBeenCalledWith(
          expect.objectContaining({ command: "help", scope }),
        ),
      ),
    );
    yield* perform(() => userEvent.type(input, "unfinished draft"));
    yield* perform(() => userEvent.keyboard("{Escape}{ArrowUp}"));
    yield* perform(() => expect(input).toHaveValue("help"));
    yield* perform(() => userEvent.keyboard("{ArrowDown}"));
    yield* perform(() => expect(input).toHaveValue("unfinished draft"));
    yield* perform(() => userEvent.keyboard("{Control>}c{/Control}"));
    yield* perform(() => expect(input).toHaveValue(""));
    yield* perform(() => expect(commands).toHaveBeenCalledTimes(1));
  }),
};

export const DraftSurvivesLogs: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const input = canvas.getByRole<HTMLInputElement>("combobox", {
      name: "Command",
    });
    yield* perform(() => userEvent.type(input, "say H friend"));
    input.setSelectionRange(5, 5);
    input.dispatchEvent(new Event("click", { bubbles: true }));
    yield* perform(() =>
      canvas.findByRole("option", { name: "Hello A greeting" }),
    );
    const popup = assertDefined(
      canvas.getByRole("listbox").parentElement,
      "Expected canvas.getByRole(listbox).parentElement to exist",
    );
    yield* perform(() => expect(popup.dataset["side"]).toBe("top"));
    emitLog();
    yield* perform(() =>
      waitFor(() =>
        expect(
          canvasElement.querySelector("[data-terminal-viewport]"),
        ).toHaveTextContent("Connection healthy"),
      ),
    );
    yield* perform(() => expect(input).toHaveFocus());
    yield* perform(() => expect(input).toHaveValue("say H friend"));
    yield* perform(() => expect(input.selectionStart).toBe(5));
    yield* perform(() => userEvent.keyboard("{Tab}"));
    yield* perform(() => expect(input).toHaveValue("say Hello friend"));
    yield* perform(() => expect(input.selectionStart).toBe(9));
    input.setSelectionRange(4, 9);
    yield* perform(() => userEvent.keyboard("{Control>}c{/Control}"));
    yield* perform(() => expect(input).toHaveValue("say Hello friend"));
    input.setSelectionRange(input.value.length, input.value.length);
    yield* perform(() =>
      userEvent.click(
        assertDefined(
          canvasElement.querySelector("[data-terminal-viewport]"),
          "Expected canvasElement.querySelector([data-terminal-viewport]) to exist",
        ),
      ),
    );
    yield* perform(() => expect(input).toHaveFocus());
  }),
};

export const CompositionAndFailure: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const input = canvas.getByRole<HTMLInputElement>("combobox", {
      name: "Command",
    });
    yield* perform(() => userEvent.type(input, "say hello"));
    input.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(commands).not.toHaveBeenCalled());
    yield* perform(() => expect(input).toHaveValue("say hello"));
    input.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "fail"));
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => waitFor(() => expect(input).toHaveValue("fail")));
    yield* perform(() => within(document.body).findByText(/Command rejected/u));
  }),
};

export const UnavailableServerAndBot: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("combobox", { name: "Command" });
    yield* perform(() => userEvent.type(input, "offline"));
    const status = yield* perform(() => canvas.findByRole("status"));
    yield* perform(() =>
      expect(status).toHaveTextContent(
        "Could not load suggestions. Check the server connection.",
      ),
    );
    yield* perform(() =>
      expect(input).toHaveAttribute("aria-describedby", status.id),
    );
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "position{Enter}"));
    yield* perform(() =>
      within(document.body).findByText(
        "The bot has not joined a world yet. Run the command again after it joins.",
      ),
    );
    yield* perform(() => expect(input).toHaveValue("position"));
  }),
};

export const EmptyPromptKeepsOutputVisible: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("combobox", { name: "Command" });
    yield* perform(() => userEvent.click(input));
    yield* perform(() =>
      userEvent.click(
        assertDefined(
          canvasElement.querySelector("[data-terminal-viewport]"),
          "Expected canvasElement.querySelector([data-terminal-viewport]) to exist",
        ),
      ),
    );
    yield* perform(() => expect(input).toHaveFocus());
    yield* Effect.sleep("200 millis");
    yield* perform(() =>
      expect(canvas.queryByRole("listbox")).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(completions).not.toHaveBeenCalled());
    yield* perform(() => userEvent.type(input, "status{Enter}"));
    yield* perform(() =>
      waitFor(() =>
        expect(commands).toHaveBeenCalledWith(
          expect.objectContaining({ command: "status" }),
        ),
      ),
    );
    yield* Effect.sleep("200 millis");
    yield* perform(() =>
      expect(canvas.queryByRole("listbox")).not.toBeInTheDocument(),
    );
    yield* perform(() => userEvent.keyboard("{Tab}"));
    yield* perform(() => expect(input).toHaveValue("help"));
    const listbox = yield* perform(() => canvas.findByRole("listbox"));
    yield* perform(() => expect(listbox).toBeVisible());
  }),
};

function DemoPromptExample() {
  return (
    <div className="min-h-screen bg-background p-6">
      <TransportContext value={null}>
        <TerminalView entries={[]} theme="mocha">
          <CommandInput scope={scope} />
        </TerminalView>
      </TransportContext>
    </div>
  );
}

export const DemoExplainsUnavailableCommands: Story = {
  render: () => <DemoPromptExample />,
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const input = within(canvasElement).getByRole("combobox", {
      name: "Command",
    });
    yield* perform(() => userEvent.type(input, "help{Enter}"));
    yield* perform(() =>
      within(document.body).findByText(/The demo cannot run commands/u),
    );
    yield* perform(() => expect(input).toHaveValue("help"));
  }),
};

export const LightTheme: Story = { args: { theme: "latte" } };
