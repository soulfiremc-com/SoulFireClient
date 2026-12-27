import { create } from "@bufbuild/protobuf";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, within } from "storybook/test";
import {
  BotConnectionPhase,
  BotDesiredState,
  BotListResponseSchema,
  BotRuntimeState,
} from "@/generated/soulfire/bot_pb";
import { InstancePermission } from "@/generated/soulfire/common_pb";
import { botStatusQueryOptions } from "@/lib/bot-status-query.ts";
import type { InstanceInfoQueryData } from "@/lib/types.ts";
import { FleetStatus } from "./fleet-status.tsx";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const entry = (
  id: string,
  runtimeState: BotRuntimeState,
  options: {
    phase?: BotConnectionPhase;
    online?: boolean;
    error?: string;
    stopped?: boolean;
  } = {},
) => ({
  profileId: id,
  accountName: id,
  isOnline: options.online ?? false,
  connectionPhase:
    options.phase ??
    (options.online
      ? BotConnectionPhase.SPAWNED
      : BotConnectionPhase.DISCONNECTED),
  status: {
    profileId: id,
    desiredState: options.stopped
      ? BotDesiredState.STOPPED
      : BotDesiredState.RUNNING,
    runtimeState,
    lastError: options.error,
  },
});

function renderFleet(
  bots: ReturnType<typeof entry>[],
  permissions: InstancePermission[] = [InstancePermission.CONTROL_BOTS],
) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the story builds its own fixtures and route tree
  const instanceInfo = {
    id: "story",
    profile: { accounts: bots.map((bot) => ({ profileId: bot.profileId })) },
    instancePermissions: permissions.map((instancePermission) => ({
      instancePermission,
      granted: true,
    })),
  } as unknown as InstanceInfoQueryData;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  queryClient.setQueryData(
    botStatusQueryOptions("story").queryKey,
    create(BotListResponseSchema, { bots }),
  );
  const router = createRouter({
    history: createMemoryHistory(),
    routeTree: createRootRoute({
      component: () => <FleetStatus instanceInfo={instanceInfo} />,
    }),
  });
  return (
    <QueryClientProvider client={queryClient}>
      {/* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the story router is not the registered app router */}
      <RouterProvider router={router as never} />
    </QueryClientProvider>
  );
}

const meta = {
  title: "Bots/Fleet status",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const NeedsAttention: Story = {
  render: () =>
    renderFleet([
      entry("Alder", BotRuntimeState.RUNNING, { online: true }),
      entry("Birch", BotRuntimeState.RETRYING, {
        error: "Connection throttled! Please wait before reconnecting.",
      }),
      entry("Iris", BotRuntimeState.FAILED, { error: "Invalid session" }),
      entry("Kelp", BotRuntimeState.FAILED, {
        error: "Connection refused: a.test:25565",
      }),
      entry("Linden", BotRuntimeState.STOPPED, { stopped: true }),
    ]),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    // Should run is not the same as connected.
    const connectedHeading = yield* perform(() =>
      canvas.findByRole("heading", {
        name: "1 of 4 running bots are connected",
      }),
    );
    yield* perform(() => expect(connectedHeading).toBeVisible());
    yield* perform(() =>
      expect(
        canvas.getByText("Cannot reach the Minecraft server"),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        canvas.getByText("The server rejected the account login"),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.getByText("Open accounts")).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        canvas.getAllByRole("button", { name: "Try connection again" }),
      ).toHaveLength(2),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Restart 1 bot" }),
      ).toBeVisible(),
    );
    const address = canvas.getByRole("button", {
      name: "Check server address",
    });
    const href = new URL(
      address.getAttribute("href") ?? "",
      globalThis.location.href,
    );
    yield* perform(() =>
      expect(href.pathname).toBe("/instance/story/settings/bot"),
    );
    yield* perform(() =>
      expect(href.searchParams.get("focusKey")).toBe("address"),
    );
    yield* perform(() =>
      expect(href.searchParams.get("guide")).toBe("connection"),
    );
  }),
};

export const ViewOnly: Story = {
  render: () =>
    renderFleet(
      [entry("Iris", BotRuntimeState.FAILED, { error: "Invalid session" })],
      [],
    ),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    const loginRejected = yield* perform(() =>
      canvas.findByText("The server rejected the account login"),
    );
    yield* perform(() => expect(loginRejected).toBeVisible());
    yield* perform(() =>
      expect(
        canvas.queryByRole("button", { name: /Restart|Try connection again/u }),
      ).toBeNull(),
    );
  }),
};

export const AllStopped: Story = {
  render: () =>
    renderFleet([
      entry("Alder", BotRuntimeState.STOPPED, { stopped: true }),
      entry("Birch", BotRuntimeState.STOPPED, { stopped: true }),
    ]),
  play: storyPlay(function* ({ canvasElement }) {
    const readyHeading = yield* perform(() =>
      within(canvasElement).findByRole("heading", {
        name: "2 bots are ready. None are running.",
      }),
    );
    yield* perform(() => expect(readyHeading).toBeVisible());
  }),
};

export const Connecting: Story = {
  render: () =>
    renderFleet([
      entry("Alder", BotRuntimeState.RUNNING, { online: true }),
      entry("Birch", BotRuntimeState.STARTING),
      entry("Cedar", BotRuntimeState.QUEUED),
    ]),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    // Joining bots show progress, so a slow join does not look stuck.
    const connectingHeading = yield* perform(() =>
      canvas.findByRole("heading", {
        name: "Connecting: 1 of 3 bots have joined",
      }),
    );
    yield* perform(() => expect(connectingHeading).toBeVisible());
    yield* perform(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        "2 bots are still joining. Bots join one after another, so keep them running.",
      ),
    );
  }),
};

export const OnlineModeServer: Story = {
  render: () =>
    renderFleet([
      entry("Iris", BotRuntimeState.FAILED, {
        error:
          "Failed to log in: Server requested Java online authentication for 'Iris', but this account uses OFFLINE authentication.",
      }),
    ]),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    const microsoftRequired = yield* perform(() =>
      canvas.findByText("The server requires Microsoft accounts"),
    );
    yield* perform(() => expect(microsoftRequired).toBeVisible());
    yield* perform(() =>
      expect(canvas.getByText("Open accounts")).toBeVisible(),
    );
  }),
};

export const JoiningWorld: Story = {
  render: () =>
    renderFleet([
      entry("Birch", BotRuntimeState.RUNNING, {
        online: true,
        phase: BotConnectionPhase.CONNECTING,
      }),
    ]),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    const heading = yield* perform(() =>
      canvas.findByRole("heading", { name: /0 of 1/u }),
    );
    yield* perform(() => expect(heading).toBeVisible());
  }),
};

export const VersionMismatch: Story = {
  render: () =>
    renderFleet([
      entry("Birch", BotRuntimeState.FAILED, { error: "Outdated client" }),
    ]),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    const link = yield* perform(() =>
      canvas.findByRole("button", { name: "Choose Minecraft version" }),
    );
    yield* perform(() =>
      expect(link.getAttribute("href")).toContain("focusKey=protocol-version"),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Try connection again" }),
      ).toBeEnabled(),
    );
  }),
};
