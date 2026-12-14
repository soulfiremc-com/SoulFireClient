import { TaggedError as TaggedFailure } from "effect/Schema";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import type { QueryClient } from "@tanstack/react-query";
import { Effect, Schema, Semaphore } from "effect";
import { Atom } from "effect/reactivity";
import {
  botDialogQueryOptions,
  botInfoQueryOptions,
  toastError,
} from "@/components/bot-view/bot-queries.ts";
import {
  BotMouseClickRequestSchema,
  BotService,
  type MouseButton,
} from "@/generated/soulfire/bot_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import i18n from "@/lib/i18n";
import {
  copyMinecraftText,
  openMinecraftUrl,
} from "@/lib/minecraft-client-actions";
import { createRpcClient } from "@/lib/rpc";
import { applyServerDialogRefresh } from "@/lib/server-dialog-query";

export class BotActionError extends TaggedFailure<
  BotActionError,
  { readonly brand: unique symbol }
>()("BotActionError", {
  message: Schema.String,
}) {}

export interface BotRef {
  readonly instanceId: string;
  readonly botId: string;
}

export interface MovementState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  sneak: boolean;
  sprint: boolean;
}

/** Creates a bot RPC client, or fails with a translated message in the demo. */
const botClient = Effect.gen(function* () {
  const transport = yield* (yield* ServerTransport).current;
  if (transport === null)
    return yield* BotActionError.make({
      message: i18n.t("instance:bots.notConnected"),
    });
  return createRpcClient(BotService, transport);
});

// The toast title already says the action failed, so a rejected action
// carries only the server's reason.
const requireSuccess = (response: {
  success: boolean;
  error?: string | undefined;
}) =>
  response.success
    ? Effect.void
    : Effect.fail(BotActionError.make({ message: response.error ?? "" }));

const toastOnError =
  (title: () => string, options?: { id?: string }) =>
  <A, E extends Error, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          toastError(title(), error, options);
        }),
      ),
    );

const refreshBotInfo = (queryClient: QueryClient, bot: BotRef) =>
  Effect.promise(() =>
    queryClient.invalidateQueries({
      queryKey: botInfoQueryOptions(bot.instanceId, bot.botId).queryKey,
    }),
  );

// Each click is a separate, short server action. One permit per bot queues
// fast repeated clicks in order instead of dropping them.
const mouseQueue = Atom.family((_bot: BotRef) => Semaphore.makeUnsafe(1));

const clickBotMouse = Effect.fn("clickBotMouse")(function* (
  bot: BotRef,
  button: MouseButton,
) {
  const client = yield* botClient;
  const response = yield* client.mouseClick(
    create(BotMouseClickRequestSchema, { ...bot, button }),
  );
  yield* requireSuccess(response);
});

/**
 * Clicks one mouse button for a bot. Every button has its own atom, so each
 * button shows its own pending state while the clicks share one queue. The
 * atoms stay alive, so a click finishes even when the panel unmounts.
 */
export const botMouseClickAtom = Atom.family(
  (key: BotRef & { readonly button: MouseButton }) => {
    const bot = { instanceId: key.instanceId, botId: key.botId };
    return appRuntime
      .fn(
        () =>
          clickBotMouse(bot, key.button).pipe(
            toastOnError(
              () => i18n.t("instance:bots.actionsPanel.clickError"),
              {
                id: `bot-mouse-error-${bot.instanceId}-${bot.botId}`,
              },
            ),
            Semaphore.withPermit(mouseQueue(bot)),
          ),
        { concurrent: true },
      )
      .pipe(Atom.keepAlive);
  },
);

export interface MovementUpdate {
  readonly queryClient: QueryClient;
}

// Movement, stop, and rotation commands share one queue per bot. Each command
// refreshes the bot info before the next one starts, so a toggle never sends
// a stale state.
const movementQueue = Atom.family((_bot: BotRef) => Semaphore.makeUnsafe(1));

const movementCommand = <Arg extends MovementUpdate, E extends Error>(
  bot: BotRef,
  run: (arg: Arg) => Effect.Effect<unknown, E, ServerTransport>,
  errorTitle: () => string,
) =>
  appRuntime
    .fn(
      (arg: Arg) =>
        run(arg).pipe(
          Effect.andThen(refreshBotInfo(arg.queryClient, bot)),
          toastOnError(errorTitle),
          Semaphore.withPermit(movementQueue(bot)),
        ),
      { concurrent: true },
    )
    // A command finishes even when the panel unmounts.
    .pipe(Atom.keepAlive);

export const botMovementStateAtom = Atom.family((bot: BotRef) =>
  movementCommand(
    bot,
    Effect.fn("setBotMovementState")(function* ({
      state,
    }: MovementUpdate & { readonly state: Partial<MovementState> }) {
      const client = yield* botClient;
      yield* client.setMovementState({ ...bot, ...state });
    }),
    () => i18n.t("instance:bots.movementPanel.movementError"),
  ),
);

export const botMovementResetAtom = Atom.family((bot: BotRef) =>
  movementCommand(
    bot,
    Effect.fn("resetBotMovement")(function* () {
      const client = yield* botClient;
      yield* client.resetMovement(bot);
    }),
    () => i18n.t("instance:bots.movementPanel.movementError"),
  ),
);

export const botRotationAtom = Atom.family((bot: BotRef) =>
  movementCommand(
    bot,
    Effect.fn("setBotRotation")(function* ({
      yaw,
      pitch,
    }: MovementUpdate & { readonly yaw: number; readonly pitch: number }) {
      const client = yield* botClient;
      yield* client.setRotation({ ...bot, yaw, pitch });
    }),
    () => i18n.t("instance:bots.movementPanel.rotationError"),
  ),
);

export interface DialogSubmission {
  readonly queryClient: QueryClient;
  readonly buttonIndex: number;
  readonly inputValues: Record<string, string>;
  readonly expectedScreenId: string;
}

const submitBotDialog = Effect.fn("submitBotDialog")(function* (
  bot: BotRef,
  { queryClient, buttonIndex, inputValues, expectedScreenId }: DialogSubmission,
) {
  const client = yield* botClient;
  const result = yield* client.submitDialog({
    ...bot,
    buttonIndex,
    inputValues,
    expectedScreenId,
  });
  yield* requireSuccess(result);
  // The copy starts now, and the action does not wait for it.
  if (result.clipboard !== undefined)
    yield* Effect.forkDetach(copyMinecraftText(result.clipboard), {
      startImmediately: true,
    });
  if (result.openUrl !== undefined) {
    const openUrl = result.openUrl;
    yield* Effect.sync(() => {
      openMinecraftUrl(openUrl);
    });
  }
  // A failed refresh must not turn an accepted action into a retryable failure.
  const state = yield* client
    .getDialog(bot)
    .pipe(Effect.orElseSucceed(() => undefined));
  yield* applyServerDialogRefresh(
    queryClient,
    botDialogQueryOptions(bot.instanceId, bot.botId).queryKey,
    expectedScreenId,
    state,
  );
  return state;
});

/**
 * Submits the server dialog on one screen of a bot. Submissions for the same
 * screen queue in order. The result is the refreshed dialog, or `undefined`
 * when the refresh failed after the server accepted the action.
 * A second submission that queues behind the first settles with the first
 * one's result, because the atom keeps one result for the whole queue.
 */
export const botDialogSubmitAtom = Atom.family(
  (key: BotRef & { readonly screenId: string | undefined }) => {
    const bot = { instanceId: key.instanceId, botId: key.botId };
    const queue = Semaphore.makeUnsafe(1);
    return appRuntime
      .fn(
        (submission: DialogSubmission) =>
          submitBotDialog(bot, submission).pipe(
            toastOnError(() => i18n.t("instance:bots.dialogPanel.submitError")),
            Effect.tapError((error) =>
              error instanceof ConnectError && error.code === Code.Aborted
                ? Effect.sync(() => {
                    void submission.queryClient.invalidateQueries({
                      queryKey: botDialogQueryOptions(bot.instanceId, bot.botId)
                        .queryKey,
                    });
                  })
                : Effect.void,
            ),
            Semaphore.withPermit(queue),
          ),
        { concurrent: true },
      )
      .pipe(Atom.keepAlive);
  },
);
