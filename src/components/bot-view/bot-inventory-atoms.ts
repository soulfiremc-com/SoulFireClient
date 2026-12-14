import { TaggedError as TaggedFailure } from "effect/Schema";
import { create } from "@bufbuild/protobuf";
import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { toastError } from "@/components/bot-view/bot-queries.ts";
import {
  BotContainerButtonClickRequestSchema,
  BotInventoryClickRequestSchema,
  BotService,
  BotSetContainerTextRequestSchema,
  type ClickType,
} from "@/generated/soulfire/bot_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import i18n from "@/lib/i18n";
import {
  botContainerScope,
  containerScopeKey,
  hotbarScopeKey,
} from "@/lib/operation-scope.ts";
import { createRpcClient } from "@/lib/rpc";

/** The demo has no bot, or the server rejected the action. */
export class ContainerActionError extends TaggedFailure<
  ContainerActionError,
  { readonly brand: unique symbol }
>()("ContainerActionError", {
  message: Schema.String,
}) {}

const botClient = Effect.gen(function* () {
  const transport = yield* (yield* ServerTransport).current;
  if (transport === null)
    return yield* ContainerActionError.make({
      message: i18n.t("instance:bots.notConnected"),
    });
  return createRpcClient(BotService, transport);
});

const requireSuccess = <
  A extends { readonly success: boolean; readonly error?: string | undefined },
  E,
  R,
>(
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    Effect.filterOrFail(
      (result) => result.success,
      (result) =>
        ContainerActionError.make({
          message:
            result.error ||
            i18n.t("instance:bots.inventoryPanel.actionRejected"),
        }),
    ),
    Effect.asVoid,
  );

const reportFailure = <A, E extends Error, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        toastError(i18n.t("instance:bots.inventoryPanel.actionError"), error);
      }),
    ),
  );

export interface BotRef {
  readonly instanceId: string;
  readonly botId: string;
}

export type ContainerAction = {
  /** The menu on screen when the user acted. */
  readonly menuId: string | undefined;
  /** Refreshes the inventory query after the action. */
  readonly refetch: () => Promise<unknown>;
} & (
  | {
      readonly action: "click";
      readonly slot: number;
      readonly clickType: ClickType;
    }
  | { readonly action: "close" }
  /** Stonecutter recipes, trades, lectern pages, and similar buttons. */
  | { readonly action: "button"; readonly buttonId: number }
  /** Anvil rename, creative search, and similar text fields. */
  | { readonly action: "text"; readonly fieldId: string; readonly text: string }
);

type BotClient = Effect.Success<typeof botClient>;

const containerRequest = (
  client: BotClient,
  { instanceId, botId }: BotRef,
  arg: ContainerAction,
) => {
  const expected = { instanceId, botId, expectedMenuId: arg.menuId };
  switch (arg.action) {
    case "click": {
      return requireSuccess(
        client.clickInventorySlot(
          create(BotInventoryClickRequestSchema, {
            ...expected,
            slot: arg.slot,
            clickType: arg.clickType,
            hotbarSlot: 0,
          }),
        ),
      );
    }
    case "close": {
      return requireSuccess(client.closeContainer(expected));
    }
    case "button": {
      return requireSuccess(
        client.clickContainerButton(
          create(BotContainerButtonClickRequestSchema, {
            ...expected,
            buttonId: arg.buttonId,
          }),
        ),
      );
    }
    case "text": {
      return requireSuccess(
        client.setContainerText(
          create(BotSetContainerTextRequestSchema, {
            ...expected,
            fieldId: arg.fieldId,
            text: arg.text,
          }),
        ),
      );
    }
    default: {
      return arg satisfies never;
    }
  }
};

const runContainerAction = Effect.fn("runContainerAction")(function* (
  bot: BotRef,
  arg: ContainerAction,
) {
  const client = yield* botClient;
  yield* containerRequest(client, bot, arg);
});

/**
 * Runs a slot click or a container control. Actions in one menu run one at
 * a time, in the order they started.
 */
export const containerActionAtom = Atom.family((bot: BotRef) =>
  appRuntime
    .fn(
      (arg: ContainerAction) =>
        runContainerAction(bot, arg).pipe(
          reportFailure,
          Effect.ensuring(
            // Text drafts wait for the server value. Clicks queue in order,
            // so they must not wait for a refresh before the next one runs.
            arg.action === "text"
              ? Effect.promise(arg.refetch)
              : Effect.sync(() => {
                  void arg.refetch();
                }),
          ),
          botContainerScope.run(
            containerScopeKey(bot.instanceId, bot.botId, arg.menuId),
          ),
        ),
      { concurrent: true },
    )
    // An action finishes even when the panel unmounts.
    .pipe(Atom.keepAlive),
);

/** Selects a hotbar slot. It keeps its own queue across menu changes. */
export const hotbarSlotAtom = Atom.family(({ instanceId, botId }: BotRef) =>
  appRuntime
    .fn(
      ({
        slot,
        refetch,
      }: {
        readonly slot: number;
        readonly refetch: () => Promise<unknown>;
      }) =>
        Effect.gen(function* () {
          const client = yield* botClient;
          yield* requireSuccess(
            client.setHotbarSlot({ instanceId, botId, slot }),
          );
        }).pipe(
          reportFailure,
          Effect.ensuring(
            Effect.sync(() => {
              void refetch();
            }),
          ),
          botContainerScope.run(hotbarScopeKey(instanceId, botId)),
        ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);
