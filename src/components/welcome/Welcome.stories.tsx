import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { useAtomValue } from "@effect/atom-react";
import { Duration, Effect, Stream } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";
import { CookieConsentBanner } from "@/components/cookie-consent-banner";
import type { WelcomePlan, WelcomeStep } from "@/lib/welcome.ts";
import { getWelcomeSetupStages } from "@/lib/welcome-setup.ts";
import {
  type WelcomeFinishState,
  WelcomeFlow,
  type WelcomeServerState,
} from "./welcome-flow.tsx";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const meta = {
  title: "Welcome/Flow",
  component: WelcomeFlow,
  args: {
    server: { status: "starting", stage: "prepare" },
    finish: { status: "idle" },
    onFinish: fn<(plan: WelcomePlan) => void>(),
    onRetryServer: fn<() => void>(),
    onUseOtherServer: fn<() => void>(),
    onSkip: fn<(step: WelcomeStep) => void>(),
    onOpenProject: fn<() => void>(),
    onFixFailure: fn<() => void>(),
  },
  parameters: { layout: "padded" },
} satisfies Meta<typeof WelcomeFlow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ChooseGoal: Story = {};

export const BeforeCookieChoice: Story = {
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="flex h-dvh flex-col">
        <main className="min-h-0 flex-1 overflow-y-auto p-4">
          <Story />
        </main>
        <CookieConsentBanner
          onAccept={fn<() => void>()}
          onDecline={fn<() => void>()}
        />
      </div>
    ),
  ],
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    const banner = canvas.getByRole("region", { name: "Analytics cookies" });
    const main = canvas.getByRole("main");
    const goal = canvas.getByRole("radio", { name: /Build with the SDK/u });
    yield* perform(() =>
      expect(main.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        banner.getBoundingClientRect().top + 1,
      ),
    );
    const next = canvas.getByRole("button", { name: "Continue" });
    yield* perform(() => expect(canvas.getByText("Step 1")).toBeVisible());
    yield* perform(() => expect(next).toBeDisabled());
    yield* perform(() => {
      goal.focus();
    });
    yield* perform(() => userEvent.keyboard("[Space]"));
    yield* perform(() => expect(goal).toBeChecked());
    yield* perform(() => expect(canvas.getByText("Step 1 of 2")).toBeVisible());
    yield* perform(() => expect(next).toBeEnabled());
    yield* perform(() => userEvent.click(next));
    yield* perform(() => expect(canvas.getByText("Step 2 of 2")).toBeVisible());
    yield* perform(() =>
      expect(canvas.getByRole("heading", { level: 1 })).toHaveFocus(),
    );
    yield* perform(() =>
      expect(
        within(banner).getByRole("button", { name: "Decline" }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        within(banner).getByRole("button", { name: "Accept" }),
      ).toBeVisible(),
    );
  }),
};

export const StressTest: Story = {
  play: storyPlay(function* ({ args, canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("radio", { name: /Stress test my server/u }),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );

    // An empty address explains the expected format.
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      expect(canvas.getByText(/Enter a server address/u)).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Use a server on this computer" }),
      ),
    );
    yield* perform(() =>
      expect(
        canvas.getByText(/servers you own or have permission to test/u),
      ).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );

    // Stress tests default to ten offline bots.
    yield* perform(() =>
      expect(
        canvas.getByRole("radio", { name: /Offline accounts/u }),
      ).toBeChecked(),
    );
    yield* perform(() =>
      expect(canvas.getByLabelText("Number of bots")).toHaveValue(10),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );

    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Start 10 bots" })),
    );
    yield* perform(() =>
      expect(args.onFinish).toHaveBeenCalledWith({
        goal: "test",
        address: "127.0.0.1:25565",
        accounts: "offline",
        botCount: 10,
      }),
    );
  }),
};

export const Developer: Story = {
  play: storyPlay(function* ({ args, canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("radio", { name: /Build with the SDK/u }),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() => expect(canvas.getByText("Step 2 of 2")).toBeVisible());
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Create project" })),
    );
    yield* perform(() =>
      expect(args.onFinish).toHaveBeenCalledWith({
        goal: "build",
        address: null,
        accounts: null,
        botCount: 0,
      }),
    );
  }),
};

export const ServerReady: Story = {
  args: { server: { status: "ready" } },
};

export const ServerFailed: Story = {
  args: {
    server: {
      status: "failed",
      failure: {
        kind: "download",
        operation: "runtime",
        stage: "prepare",
        retryable: true,
        canResume: true,
      },
    },
  },
  play: storyPlay(function* ({ args, canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      expect(canvas.queryByText("Getting SoulFire ready")).toBeNull(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByText(/Answer the questions while it works/u),
      ).toBeNull(),
    );
    yield* perform(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "SoulFire could not download a required file",
      ),
    );
    const goal = canvas.getByRole("radio", { name: /Build with the SDK/u });
    const settings = canvas.getByRole("button", {
      name: "Change startup settings",
    });
    const page = within(canvasElement.ownerDocument.body);
    yield* perform(() => userEvent.click(goal));
    yield* perform(() => userEvent.click(settings));
    const dialog = yield* perform(() =>
      page.findByRole("dialog", { name: "Change startup settings" }),
    );
    yield* perform(() =>
      expect(dialog).toContainElement(
        within(dialog).getByRole("button", { name: "Back" }),
      ),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => waitFor(() => expect(settings).toHaveFocus()));
    yield* perform(() => expect(goal).toBeChecked());
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Resume download" })),
    );
    yield* perform(() => expect(args.onRetryServer).toHaveBeenCalledTimes(1));
    yield* perform(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent("Prepare Java"),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("link", { name: "Open official server releases" }),
      ).toBeNull(),
    );
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Use another SoulFire server" }),
      ),
    );
    yield* perform(() =>
      expect(args.onUseOtherServer).toHaveBeenCalledTimes(1),
    );
    yield* perform(() => expect(args.onSkip).not.toHaveBeenCalled());
  }),
};

/** Emits each value after its delay, measured from the previous value. */
function playSteps<A>(steps: readonly (readonly [Duration.Input, A])[]) {
  return Stream.fromIterable(steps).pipe(
    Stream.mapEffect(([delay, value]) => Effect.as(Effect.sleep(delay), value)),
  );
}

const startingServer: WelcomeServerState = {
  status: "starting",
  stage: "prepare",
};

/** The server starts, connects and is ready 9, 14 and 17 seconds after mount. */
const simulatedServerAtom = Atom.make(
  playSteps<WelcomeServerState>([
    ["9 seconds", { status: "starting", stage: "start" }],
    ["5 seconds", { status: "starting", stage: "connect" }],
    ["3 seconds", { status: "ready" }],
  ]),
);

/** Runs each setup stage of a plan 1.2 seconds after the previous one. */
const simulatedSetupAtom = Atom.family((plan: WelcomePlan) =>
  Atom.make(
    playSteps<WelcomeFinishState>(
      getWelcomeSetupStages(plan).map((stage, index) => [
        index === 0 ? Duration.zero : "1200 millis",
        { status: "running", stage },
      ]),
    ),
  ),
);

/** Setup waits in the queue until the server is ready. */
const queuedSetupAtom = Atom.make(AsyncResult.initial<WelcomeFinishState>());

/** Plays the server startup and setup on timers, for demos and reviews. */
function SimulatedFirstRun() {
  const server = AsyncResult.getOrElse(
    useAtomValue(simulatedServerAtom),
    () => startingServer,
  );
  const [plan, setPlan] = useState<WelcomePlan | null>(null);
  const setup = useAtomValue(
    plan !== null && server.status === "ready"
      ? simulatedSetupAtom(plan)
      : queuedSetupAtom,
  );
  const finish: WelcomeFinishState =
    plan === null
      ? { status: "idle" }
      : AsyncResult.getOrElse(setup, () => ({ status: "queued" }));

  return (
    <WelcomeFlow
      server={server}
      finish={finish}
      onFinish={(next) => {
        setPlan(next);
      }}
      onRetryServer={() => {}}
      onUseOtherServer={() => {}}
      onSkip={() => {}}
      onOpenProject={() => {}}
      onFixFailure={() => {}}
    />
  );
}

export const SimulatedRun: Story = {
  render: () => <SimulatedFirstRun />,
};

export const FirstBotFailed: Story = {
  args: {
    server: { status: "ready" },
    finish: {
      status: "connectFailed",
      kind: "onlineAuth",
      message: "Failed to verify username!",
      fixLabelKey: "fleet.fix.accounts",
    },
  },
  play: storyPlay(function* ({ args, canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("radio", { name: /Stress test my server/u }),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      userEvent.type(
        canvas.getByRole("textbox", { name: "Server address" }),
        "play.example.com",
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      expect(
        canvas.getByText("The server requires Microsoft accounts"),
      ).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Open accounts" })),
    );
    yield* perform(() => expect(args.onFixFailure).toHaveBeenCalled());
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Open the project" })),
    );
    yield* perform(() => expect(args.onOpenProject).toHaveBeenCalled());
  }),
};
