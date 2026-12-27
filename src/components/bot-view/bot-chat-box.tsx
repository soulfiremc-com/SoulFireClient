import { forkApp } from "@/lib/runtime";
import { useAtomAction } from "@/hooks/use-atom-action";
import { createRpcClient } from "@/lib/rpc";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Transport } from "@connectrpc/connect";
import { Cause, Effect, Exit, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { LoaderCircleIcon, SendIcon } from "lucide-react";
import { use, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConnectError } from "@connectrpc/connect";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group.tsx";
import { ChatService } from "@/generated/soulfire/chat_pb";
import { BotActionStatus } from "@/generated/soulfire/bot_live_pb";

/** The server did not complete a chat message or command. */
class BotChatRejectedError extends TaggedFailure<
  BotChatRejectedError,
  { readonly brand: unique symbol }
>()("BotChatRejectedError", { message: Schema.String }) {}

/**
 * Sends one chat message, or a command when it starts with "/". Each chat
 * box makes its own atom, so unmounting stops a pending send.
 */
const makeBotChatAtom = () =>
  Atom.fn(
    Effect.fn("sendBotChat")(function* ({
      transport,
      instanceId,
      botId,
      text,
      cancelledMessage,
    }: {
      readonly transport: Transport;
      readonly instanceId: string;
      readonly botId: string;
      readonly text: string;
      readonly cancelledMessage: string;
    }) {
      const client = createRpcClient(ChatService, transport);
      const scope = { instanceId, botId };
      const response = yield* text.startsWith("/")
        ? client.sendCommand({ scope, command: text.slice(1) })
        : client.sendPublicChat({ scope, message: text });
      const result = response.result;
      if (result?.status === BotActionStatus.FAILED)
        return yield* BotChatRejectedError.make({
          message: result.error ?? "",
        });
      if (result?.status === BotActionStatus.CANCELLED)
        return yield* BotChatRejectedError.make({ message: cancelledMessage });
      // A missing or unspecified status still means the server accepted the call.
      return text;
    }),
  );

/** Sends one public chat message or command as this bot. */
export function BotChatBox(props: {
  instanceId: string;
  botId: string;
  disabledReason?: string | undefined;
}) {
  const { t } = useTranslation("instance");
  const transport = use(TransportContext);
  const inputId = useId();
  const [message, setMessage] = useState("");
  const disabled = props.disabledReason !== undefined || transport === null;
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [chatAtom] = useState(makeBotChatAtom);
  const sendResult = useAtomValue(chatAtom);
  const sendChat = useAtomAction(chatAtom);
  const resetSend = useAtomSet(chatAtom);
  const isPending = sendResult.waiting;
  const isSuccess = !isPending && AsyncResult.isSuccess(sendResult);
  const sendError =
    !isPending && AsyncResult.isFailure(sendResult)
      ? Cause.squash(sendResult.cause)
      : undefined;
  const errorMessage =
    sendError instanceof ConnectError
      ? sendError.rawMessage
      : sendError instanceof Error
        ? sendError.message
        : undefined;
  const submit = () => {
    const text = message.trim();
    if (text === "" || disabled || isPending) return;
    forkApp(
      sendChat({
        transport,
        instanceId: props.instanceId,
        botId: props.botId,
        text,
        cancelledMessage: t("bots.chatPanel.cancelled"),
      }).pipe(
        Effect.flatMap((exit) =>
          Effect.sync(() => {
            if (Exit.isSuccess(exit))
              setMessage((draft) => (draft.trim() === text ? "" : draft));
          }),
        ),
      ),
    );
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field>
        <FieldLabel htmlFor={inputId}>{t("bots.chatPanel.label")}</FieldLabel>
        <InputGroup>
          <InputGroupInput
            id={inputId}
            value={message}
            disabled={disabled}
            placeholder={t("bots.chatPanel.placeholder")}
            onChange={(event) => {
              setMessage(event.currentTarget.value);
              if (!isPending) resetSend(Atom.Reset);
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              type="submit"
              disabled={disabled || isPending || message.trim() === ""}
            >
              {isPending ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : (
                <SendIcon />
              )}
              <span>{t("bots.chatPanel.send")}</span>
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- FieldDescription renders a p, and the status role announces this update */}
        <FieldDescription role="status">
          {props.disabledReason ??
            (transport === null
              ? t("bots.chatPanel.demo")
              : isPending
                ? t("bots.chatPanel.sending")
                : isSuccess
                  ? t("bots.chatPanel.sent")
                  : t("bots.chatPanel.help"))}
        </FieldDescription>
        {sendError !== undefined && (
          <FieldError>
            {errorMessage
              ? t("bots.chatPanel.sendErrorReason", { reason: errorMessage })
              : t("bots.chatPanel.sendError")}
          </FieldError>
        )}
      </Field>
    </form>
  );
}
