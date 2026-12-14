import { createRouterTransport } from "@connectrpc/connect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Deferred, Effect, Exit } from "effect";
import { useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import {
  ChatService,
  type SendCommandRequest,
  type SendPublicChatRequest,
} from "@/generated/soulfire/chat_pb";
import { BotActionStatus } from "@/generated/soulfire/bot_live_pb";
import { BotChatBox } from "./bot-chat-box.tsx";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const requests =
  fn<
    (
      ...call:
        | [kind: "chat", request: SendPublicChatRequest]
        | [kind: "command", request: SendCommandRequest]
    ) => void
  >();
const OUTCOMES: readonly Outcome[] = [
  "completed",
  "failed",
  "cancelled",
  "noResult",
];
let pending = false;
type Outcome = "completed" | "failed" | "cancelled" | "noResult";
let outcome: Outcome = "completed";
let finish: (() => void) | undefined;
const response = Effect.fn("response")(function* () {
  if (pending) {
    const delivered = Deferred.makeUnsafe<undefined>();
    finish = () => {
      Deferred.doneUnsafe(delivered, Exit.succeed(undefined));
    };
    yield* Deferred.await(delivered);
  }
  switch (outcome) {
    case "completed": {
      return { result: { status: BotActionStatus.COMPLETED } };
    }
    case "failed": {
      return {
        result: {
          status: BotActionStatus.FAILED,
          error: "Chat is unavailable",
        },
      };
    }
    case "cancelled": {
      return { result: { status: BotActionStatus.CANCELLED } };
    }
    case "noResult": {
      return {};
    }
    default: {
      return outcome satisfies never;
    }
  }
});
const deliver = () => runStoryEffect(response());
const transport = createRouterTransport((router) => {
  router.service(ChatService, {
    sendPublicChat: (request) => {
      requests("chat", request);
      return deliver();
    },
    sendCommand: (request) => {
      requests("command", request);
      return deliver();
    },
  });
});

const meta = {
  title: "Bots/Chat composer",
  component: BotChatBox,
  args: { instanceId: "instance-example", botId: "bot-example" },
  beforeEach: ({ parameters }) => {
    pending = parameters["pendingDelivery"] === true;
    const requestedOutcome: unknown = parameters["outcome"];
    outcome =
      OUTCOMES.find((candidate) => candidate === requestedOutcome) ??
      "completed";
    requests.mockClear();
    finish = undefined;
    return () => {
      finish?.();
    };
  },
  decorators: [
    (Story) => {
      // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
      const [client] = useState(() => new QueryClient());
      return (
        <QueryClientProvider client={client}>
          <TransportContext value={transport}>
            <Story />
          </TransportContext>
        </QueryClientProvider>
      );
    },
  ],
} satisfies Meta<typeof BotChatBox>;
export default meta;
type Story = StoryObj<typeof meta>;

export const KeepsNewDraftDuringSend: Story = {
  parameters: { pendingDelivery: true },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const input = canvas.getByRole("textbox", { name: "Send as this bot" });
    const send = canvas.getByRole("button", { name: "Send" });
    yield* perform(() => userEvent.type(input, "First message"));
    yield* perform(() => userEvent.click(send));
    yield* perform(() =>
      waitFor(() => expect(requests).toHaveBeenCalledTimes(1)),
    );
    yield* perform(() => expect(send).toBeDisabled());
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "Next draft"));
    finish?.();
    yield* perform(() => waitFor(() => expect(send).toBeEnabled()));
    yield* perform(() => expect(input).toHaveValue("Next draft"));
    yield* perform(() =>
      expect(
        requests.mock.calls.find(([kind]) => kind === "chat")?.[1],
      ).toMatchObject({
        message: "First message",
        scope: { instanceId: "instance-example", botId: "bot-example" },
      }),
    );
  }),
};

export const RoutesCommandToThisBot: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    const input = canvas.getByRole("textbox", { name: "Send as this bot" });
    yield* perform(() => userEvent.type(input, "/list"));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Send" })),
    );
    yield* perform(() => waitFor(() => expect(input).toHaveValue("")));
    yield* perform(() => expect(canvas.getByText("Sent.")).toBeVisible());
    yield* perform(() =>
      expect(
        requests.mock.calls.find(([kind]) => kind === "command")?.[1],
      ).toMatchObject({
        command: "list",
        scope: { instanceId: "instance-example", botId: "bot-example" },
      }),
    );
  }),
};

export const KeepsDraftWhenActionFails: Story = {
  parameters: { outcome: "failed" },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const input = canvas.getByRole("textbox", { name: "Send as this bot" });
    const send = canvas.getByRole("button", { name: "Send" });
    yield* perform(() => userEvent.type(input, "Keep this message"));
    yield* perform(() => userEvent.click(send));
    const sendError = yield* perform(() =>
      canvas.findByText("Could not send the message: Chat is unavailable"),
    );
    yield* perform(() => expect(sendError).toBeVisible());
    yield* perform(() => expect(input).toHaveValue("Keep this message"));
    yield* perform(() => expect(send).toBeEnabled());
    yield* perform(() => expect(requests).toHaveBeenCalledTimes(1));
  }),
};

export const ExplainsReplacedMessage: Story = {
  parameters: { outcome: "cancelled" },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const input = canvas.getByRole("textbox", { name: "Send as this bot" });
    yield* perform(() => userEvent.type(input, "Replaced message"));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Send" })),
    );
    const takeoverNotice = yield* perform(() =>
      canvas.findByText(/Another bot action took over chat/u),
    );
    yield* perform(() => expect(takeoverNotice).toBeVisible());
    yield* perform(() => expect(input).toHaveValue("Replaced message"));
  }),
};

export const AcceptsResponseWithoutResult: Story = {
  parameters: { outcome: "noResult" },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const input = canvas.getByRole("textbox", { name: "Send as this bot" });
    yield* perform(() => userEvent.type(input, "Hello"));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Send" })),
    );
    yield* perform(() => waitFor(() => expect(input).toHaveValue("")));
    yield* perform(() =>
      expect(canvas.queryByText(/Could not send/u)).toBeNull(),
    );
  }),
};
