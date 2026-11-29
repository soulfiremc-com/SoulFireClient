import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { useEffect, useState } from "react";
import type { WelcomePlan, WelcomeStep } from "@/lib/welcome.ts";
import { getWelcomeSetupStages } from "@/lib/welcome-setup.ts";
import {
  type WelcomeFinishState,
  WelcomeFlow,
  type WelcomeServerState,
} from "./welcome-flow.tsx";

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

export const StressTest: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("radio", { name: /Stress test my server/u }),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));

    // An empty address explains the expected format.
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));
    await expect(canvas.getByText(/Enter a server address/u)).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Use a server on this computer" }),
    );
    await expect(
      canvas.getByText(/servers you own or have permission to test/u),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));

    // Stress tests default to ten offline bots.
    await expect(
      canvas.getByRole("radio", { name: /Offline accounts/u }),
    ).toBeChecked();
    await expect(canvas.getByLabelText("Number of bots")).toHaveValue(10);
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));

    await userEvent.click(
      canvas.getByRole("button", { name: "Start 10 bots" }),
    );
    await expect(args.onFinish).toHaveBeenCalledWith({
      goal: "test",
      address: "127.0.0.1:25565",
      accounts: "offline",
      botCount: 10,
    });
  },
};

export const Developer: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("radio", { name: /Build with the SDK/u }),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));
    await expect(canvas.getByText("Step 2 of 2")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Create project" }),
    );
    await expect(args.onFinish).toHaveBeenCalledWith({
      goal: "build",
      address: null,
      accounts: null,
      botCount: 0,
    });
  },
};

export const ServerReady: Story = {
  args: { server: { status: "ready" } },
};

export const ServerFailed: Story = {
  args: { server: { status: "failed", failure: "download" } },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "SoulFire could not download a required file",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetryServer).toHaveBeenCalled();
  },
};

/** Plays the server startup and setup on timers, for demos and reviews. */
function SimulatedFirstRun() {
  const [server, setServer] = useState<WelcomeServerState>({
    status: "starting",
    stage: "prepare",
  });
  const [finish, setFinish] = useState<WelcomeFinishState>({ status: "idle" });
  const [plan, setPlan] = useState<WelcomePlan | null>(null);

  useEffect(() => {
    const timers = [
      setTimeout(() => {
        setServer({ status: "starting", stage: "start" });
      }, 9000),
      setTimeout(() => {
        setServer({ status: "starting", stage: "connect" });
      }, 14_000),
      setTimeout(() => {
        setServer({ status: "ready" });
      }, 17_000),
    ];
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (plan === null || server.status !== "ready") return undefined;
    const stages = getWelcomeSetupStages(plan);
    const timers = stages.map((stage, index) =>
      setTimeout(() => {
        setFinish({ status: "running", stage });
      }, index * 1200),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [plan, server.status]);

  return (
    <WelcomeFlow
      server={server}
      finish={finish}
      onFinish={(next) => {
        setPlan(next);
        setFinish({ status: "queued" });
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
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("radio", { name: /Stress test my server/u }),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Server address" }),
      "play.example.com",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));
    await expect(
      canvas.getByText("The server requires Microsoft accounts"),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Open accounts" }),
    );
    await expect(args.onFixFailure).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Open the project" }),
    );
    await expect(args.onOpenProject).toHaveBeenCalled();
  },
};
