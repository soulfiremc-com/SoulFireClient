import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import type { WelcomePlan, WelcomeStep } from "@/lib/welcome.ts";
import { WelcomeFlow } from "./welcome-flow.tsx";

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
