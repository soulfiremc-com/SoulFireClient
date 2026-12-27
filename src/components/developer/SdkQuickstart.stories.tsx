import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor, within } from "storybook/test";
import { useState, type ComponentProps } from "react";
import { ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SdkQuickstart } from "./sdk-quickstart.tsx";
import { callbackSignal } from "@/lib/callback-signal";
import type { SdkProjectCheckResult } from "@/lib/sdk-project-check";
import type { GenerateApiToken } from "./sdk-token-atom.ts";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const token = "test-api-token-not-a-secret";
const readProject = fn<() => Effect.Effect<SdkProjectCheckResult>>(() =>
  Effect.succeed("ready"),
);
const writeClipboard = fn<Clipboard["writeText"]>();

const meta = {
  title: "Developers/SDK quickstart",
  component: SdkQuickstart,
  args: {
    serverUrl: "http://127.0.0.1:43217",
    instanceId: "11111111-1111-4111-8111-111111111111",
    instanceName: "Development server",
    bots: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Builder",
        online: true,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Miner",
        online: false,
      },
    ],
    integrated: true,
    checkProject: readProject,
    generateToken: fn<GenerateApiToken>(() => Effect.succeed(token)),
    onOpenAccounts: fn<() => void>(),
    onOpenBots: fn<() => void>(),
  },
  beforeEach: () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    // Drop queued one-time results, such as an unused rejection.
    readProject.mockReset();
    writeClipboard.mockReset();
    writeClipboard.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: writeClipboard },
    });
    return () => {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    };
  },
} satisfies Meta<typeof SdkQuickstart>;
export default meta;
type Story = StoryObj<typeof meta>;

export const LocalServer: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    // The page heading now comes from the page layout, not this component.
    yield* perform(() =>
      expect(
        canvas.getByText("Local connection", { exact: true }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Python" })),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("example.py")).toHaveTextContent(
        "yield from instance.bots()",
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Run locally" })),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("combobox", { name: "Terminal platform" }),
      ),
    );
    const terminalPlatformListbox = yield* perform(() =>
      within(document.body).findByRole("listbox", {
        name: "Terminal platform",
      }),
    );
    yield* perform(() => expect(terminalPlatformListbox).toBeVisible());
    const windowsPowershellOption = yield* perform(() =>
      within(document.body).findByRole("option", {
        name: "Windows PowerShell",
      }),
    );
    yield* perform(() => userEvent.click(windowsPowershellOption));
    yield* perform(() =>
      expect(canvas.getByLabelText("Install dependencies")).toHaveTextContent(
        "py -3.14 -m venv .venv",
      ),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("Set the token and run")).toHaveTextContent(
        "$env:SOULFIRE_TOKEN",
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Read state" })),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("combobox", { name: "Bot" })),
    );
    const botListbox = yield* perform(() =>
      within(document.body).findByRole("listbox", { name: "Bot" }),
    );
    yield* perform(() => expect(botListbox).toBeVisible());
    const minerOption = yield* perform(() =>
      within(document.body).findByRole("option", { name: /Miner/u }),
    );
    yield* perform(() => userEvent.click(minerOption));
    yield* perform(() =>
      expect(canvas.getByLabelText("example.py")).toHaveTextContent(
        'instance.bot("33333333-3333-4333-8333-333333333333")',
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Send chat" })),
    );
    yield* perform(() =>
      expect(
        canvas.getByText("This bot is not connected", { exact: true }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("example.py")).toHaveTextContent(
        "yield from bot.chat.send",
      ),
    );
  }),
};

export const PrivateToken: Story = {
  play: storyPlay(function* ({ canvas, userEvent, args }) {
    yield* perform(() => expect(args.generateToken).not.toHaveBeenCalled());
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Generate personal token" }),
      ),
    );
    const input = yield* perform(() =>
      canvas.findByLabelText("Personal API token"),
    );
    yield* perform(() => waitFor(() => expect(input).toHaveValue(token)));
    yield* perform(() => expect(input).toHaveAttribute("type", "password"));
    yield* perform(() =>
      expect(canvas.getByLabelText("example.ts")).not.toHaveTextContent(token),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Run locally" })),
    );
    yield* perform(() =>
      expect(
        canvas.getByLabelText("Set the token and run"),
      ).not.toHaveTextContent(token),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Copy API token" })),
    );
    yield* perform(() =>
      waitFor(() => expect(writeClipboard).toHaveBeenCalledWith(token)),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(document.body).getByText("Copied to clipboard"),
        ).toBeVisible(),
      ),
    );
    yield* perform(() => expect(document.body).not.toHaveTextContent(token));
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Copy agent prompt" }),
      ),
    );
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            const prompt = writeClipboard.mock.calls.at(-1)?.[0];
            yield* perform(() => expect(prompt).toContain("SOULFIRE_TOKEN"));
            yield* perform(() => expect(prompt).not.toContain(token));
          }),
        ),
      ),
    );
  }),
};

export const ClipboardFailure: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    writeClipboard.mockRejectedValueOnce(new Error("Clipboard blocked"));
    const button = canvas.getByRole("button", { name: "Copy project ID" });
    yield* perform(() => userEvent.click(button));
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(document.body).getByText("Could not copy to clipboard"),
        ).toBeVisible(),
      ),
    );
    // A failed copy must not show the check mark.
    yield* perform(() =>
      expect(button.querySelector(".lucide-check")).toBeNull(),
    );

    yield* perform(() => userEvent.click(button));
    yield* perform(() =>
      waitFor(() =>
        expect(button.querySelector(".lucide-check")).not.toBeNull(),
      ),
    );
  }),
};

export const EmptyInstance: Story = {
  args: { bots: [] },
  play: storyPlay(function* ({ canvas, userEvent, args }) {
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Copy script" })).toBeEnabled(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Read state" })),
    );
    yield* perform(() =>
      expect(canvas.getByText("Add an account to choose a bot")).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Copy script" }),
      ).toBeDisabled(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Run locally" })),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Copy run commands" }),
      ).toBeEnabled(),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Copy agent prompt" }),
      ),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(writeClipboard.mock.calls.at(-1)?.[0]).toContain(
          "Ask me for a bot profile ID",
        ),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Open accounts" })),
    );
    yield* perform(() => expect(args.onOpenAccounts).toHaveBeenCalled());
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "List bots" })),
    );
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Copy script" })).toBeEnabled(),
    );
  }),
};

export const ProjectReadRecovery: Story = {
  args: { bots: [] },
  play: storyPlay(function* ({ canvas, userEvent, args }) {
    const stalled = callbackSignal<SdkProjectCheckResult>();
    readProject.mockReturnValueOnce(stalled.await);
    yield* perform(() => expect(readProject).not.toHaveBeenCalled());
    const check = canvas.getByRole("button", { name: "Check project access" });
    check.focus();
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      expect(check).toHaveAttribute("aria-disabled", "true"),
    );
    yield* perform(() => expect(check).toHaveFocus());
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(readProject).toHaveBeenCalledTimes(1));
    stalled.resolve("timeout");
    const retry = yield* perform(() =>
      canvas.findByRole("button", { name: "Try again" }),
    );
    yield* perform(() =>
      expect(canvas.getByText(/The server took too long/u)).toBeVisible(),
    );
    yield* perform(() => expect(retry).toHaveFocus());
    yield* perform(() => userEvent.keyboard("{Enter}"));
    const success = yield* perform(() =>
      canvas.findByText(/This app can read the bot list/u),
    );
    yield* perform(() => expect(success).toBeVisible());
    yield* perform(() => expect(readProject).toHaveBeenCalledTimes(2));
    yield* perform(() => expect(args.generateToken).not.toHaveBeenCalled());
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Check again" })).toBeEnabled(),
    );
  }),
};

export const RestrictedUser: Story = {
  render: (args) => (
    <SdkQuickstart
      {...args}
      generateToken={undefined}
      checkProject={undefined}
    />
  ),
  play: storyPlay(function* ({ canvas }) {
    yield* perform(() =>
      expect(
        canvas.getByText(/Ask a project administrator for permission/u),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: "Check project access" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: "Generate personal token" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(
        canvas.getByText(/Ask your administrator for a personal API token/u),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Copy script" })).toBeEnabled(),
    );
  }),
};

export const Demo: Story = {
  args: {
    demo: true,
    serverUrl: null,
    integrated: false,
    instanceId: "demo",
    instanceName: "Demo",
  },
  play: storyPlay(function* ({ canvas, args, userEvent }) {
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: "Check project access" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(
        canvas.getByText(/Demo values are shown in the examples/u),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: "Generate personal token" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Copy script" })).toBeEnabled(),
    );
    yield* perform(() => expect(args.generateToken).not.toHaveBeenCalled());
    yield* perform(() =>
      expect(canvas.getByLabelText("example.ts")).toHaveTextContent(
        "YOUR_SOULFIRE_SERVER_URL",
      ),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("example.ts")).toHaveTextContent(
        'client.instance("demo")',
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Copy script" })),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(writeClipboard).toHaveBeenCalledWith(
          canvas.getByLabelText("example.ts").textContent,
        ),
      ),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Copy agent prompt" }),
      ),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(writeClipboard.mock.calls.at(-1)?.[0]).toContain(
          "All target values are samples",
        ),
      ),
    );
  }),
};

export const TokenFailure: Story = {
  args: {
    generateToken: fn<GenerateApiToken>(() =>
      Effect.fail(new ConnectError("A private upstream response")),
    ),
  },
  play: storyPlay(function* ({ canvas, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Generate personal token" }),
      ),
    );
    const tokenError = yield* perform(() =>
      canvas.findByText("Could not generate a token"),
    );
    yield* perform(() => expect(tokenError).toBeVisible());
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Generate personal token" }),
      ).toBeEnabled(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByLabelText("Personal API token"),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(document.body).not.toHaveTextContent(
        "A private upstream response",
      ),
    );
  }),
};

export const RemoteServer: Story = {
  args: { serverUrl: "https://soulfire.example.test/api", integrated: false },
  play: storyPlay(function* ({ canvas, userEvent }) {
    yield* perform(() =>
      expect(
        canvas.getByText("Remote connection", { exact: true }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("example.ts")).toHaveTextContent(
        'baseUrl: "https://soulfire.example.test/api"',
      ),
    );
    // One click selects the whole read-only address for a manual copy.
    const address = canvas.getByRole<HTMLInputElement>("textbox", {
      name: "SoulFire API address",
    });
    yield* perform(() => userEvent.click(address));
    yield* perform(() =>
      expect(
        address.value.slice(
          address.selectionStart ?? 0,
          address.selectionEnd ?? 0,
        ),
      ).toBe("https://soulfire.example.test/api"),
    );
  }),
};

export const DarkServer: Story = {
  globals: { theme: "dark" },
  play: storyPlay(function* ({ canvas }) {
    const code = canvas.getByLabelText("example.ts");
    yield* perform(() =>
      waitFor(() => expect(code).toHaveAttribute("data-highlighted", "true")),
    );
    const tokens = code.querySelectorAll<HTMLElement>("[data-syntax-token]");
    yield* perform(() => expect(tokens.length).toBeGreaterThan(1));
    yield* perform(() =>
      expect(
        new Set(
          Array.from(tokens, (element) => getComputedStyle(element).color),
        ).size,
      ).toBeGreaterThan(1),
    );
  }),
};

function InstanceSelectionExample(args: ComponentProps<typeof SdkQuickstart>) {
  const [instanceId, setInstanceId] = useState(args.instanceId);
  const instance = args.instances?.find((entry) => entry.id === instanceId);
  return (
    <SdkQuickstart
      {...args}
      instanceId={instanceId}
      instanceName={instance?.name ?? args.instanceName}
      onInstanceChange={(next) => {
        args.onInstanceChange?.(next);
        setInstanceId(next);
      }}
    />
  );
}

export const InstanceSelection: Story = {
  args: {
    instances: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Development server",
      },
      { id: "44444444-4444-4444-8444-444444444444", name: "Test fleet" },
    ],
    onInstanceChange: fn<() => void>(),
  },
  render: (args) => <InstanceSelectionExample {...args} />,
  play: storyPlay(function* ({ canvas, userEvent, args }) {
    const interrupted = fn<() => void>();
    readProject.mockReturnValueOnce(
      Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(interrupted))),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Check project access" }),
      ),
    );
    yield* perform(() => expect(readProject).toHaveBeenCalledTimes(1));

    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Generate personal token" }),
      ),
    );
    const personalApiTokenField = yield* perform(() =>
      canvas.findByLabelText("Personal API token"),
    );
    yield* perform(() => expect(personalApiTokenField).toHaveValue(token));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Python" })),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("combobox", { name: "Project" })),
    );
    const testFleetOption = yield* perform(() =>
      within(document.body).findByRole("option", { name: "Test fleet" }),
    );
    yield* perform(() => userEvent.click(testFleetOption));
    yield* perform(() =>
      waitFor(() => expect(interrupted).toHaveBeenCalledTimes(1)),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Check project access" }),
      ).toBeEnabled(),
    );
    yield* perform(() => expect(readProject).toHaveBeenCalledTimes(1));
    yield* perform(() =>
      expect(args.onInstanceChange).toHaveBeenCalledWith(
        "44444444-4444-4444-8444-444444444444",
      ),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("example.py")).toHaveTextContent(
        'client.instance("44444444-4444-4444-8444-444444444444")',
      ),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("Personal API token")).toHaveValue(token),
    );
    yield* perform(() => expect(args.generateToken).toHaveBeenCalledTimes(1));
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Copy agent prompt" }),
      ),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(writeClipboard.mock.calls.at(-1)?.[0]).toContain(
          "44444444-4444-4444-8444-444444444444",
        ),
      ),
    );
  }),
};

export const Impersonating: Story = {
  args: { impersonating: true },
  play: storyPlay(function* ({ canvas, args }) {
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: "Check project access" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: "Generate personal token" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(
        canvas.getByText(/Stop impersonating to generate your own API token/u),
      ).toBeVisible(),
    );
    yield* perform(() => expect(args.generateToken).not.toHaveBeenCalled());
  }),
};
