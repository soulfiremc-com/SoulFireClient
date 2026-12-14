import { TaggedError as TaggedFailure } from "effect/Schema";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { Console, Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import { botInfoQueryOptions } from "@/components/bot-view/bot-queries.ts";
import { BotDesiredState, BotService } from "@/generated/soulfire/bot_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import { reportDemoWrite, withProgressToast } from "@/lib/atom-toast.ts";
import { selectBotsToStart } from "@/lib/bot-fleet.ts";
import { toastError } from "@/lib/error-toast.ts";
import i18n from "@/lib/i18n";
import {
  DemoReadOnlyError,
  isDemoReadOnlyError,
} from "@/lib/instance-mutations.ts";
import { botStateScope } from "@/lib/operation-scope.ts";
import { captureEvent, reportBotStart } from "@/lib/posthog.ts";
import { queryKeys } from "@/lib/query-keys.ts";
import { createRpcClient, type RpcClient } from "@/lib/rpc";

export class BotStateError extends TaggedFailure<
  BotStateError,
  { readonly brand: unique symbol }
>()("BotStateError", {
  message: Schema.String,
}) {}

type BotClient = RpcClient<typeof BotService>;

/** The bot client, or `undefined` in the demo. */
const botClient = Effect.gen(function* () {
  const transport = yield* (yield* ServerTransport).current;
  return transport === null
    ? undefined
    : createRpcClient(BotService, transport);
});

const invalidate = (queryClient: QueryClient, keys: QueryKey[]) =>
  Effect.forEach(
    keys,
    (queryKey) =>
      Effect.promise(() => queryClient.invalidateQueries({ queryKey })),
    { concurrency: "unbounded", discard: true },
  );

/** Queries that show the bot states of an instance. */
export const botStateQueryKeys = (instanceId: string): QueryKey[] => [
  queryKeys.botStatus(instanceId),
  queryKeys.instanceInfo(instanceId),
  queryKeys.instanceMetrics(instanceId),
  queryKeys.instanceList(),
];

// An empty list can mean every bot to the server, so never send one.
const setDesiredState = (
  client: BotClient,
  instanceId: string,
  botIds: string[],
  desiredState: BotDesiredState,
) =>
  botIds.length === 0
    ? Effect.succeed([])
    : client
        .setBotsDesiredState({ instanceId, botIds, desiredState })
        .pipe(Effect.map((response) => response.bots));

/** Starts stopped bots, picked from the latest bot list. */
const startBots = Effect.fn("startBots")(function* (
  client: BotClient,
  instanceId: string,
  count: number | undefined,
  shuffle: boolean,
) {
  const latest = yield* client.getBotList({ instanceId });
  return yield* setDesiredState(
    client,
    instanceId,
    selectBotsToStart(latest.bots, count, shuffle),
    BotDesiredState.RUNNING,
  );
});

/**
 * Runs a bot state change in the instance's bot state queue, then refreshes
 * the queries. The queue keeps changes from the controls, the bot pages and
 * the command palette in the order they started.
 */
const botStateAction = <
  Arg extends { readonly queryClient: QueryClient },
  A,
  E,
>(
  instanceId: string,
  run: (arg: Arg) => Effect.Effect<A, E, ServerTransport>,
  refreshKeys: (arg: Arg) => QueryKey[],
) =>
  appRuntime
    .fn(
      (arg: Arg) =>
        run(arg).pipe(
          Effect.ensuring(invalidate(arg.queryClient, refreshKeys(arg))),
          botStateScope.run(instanceId),
        ),
      { concurrent: true },
    )
    // A change finishes even when its component unmounts.
    .pipe(Atom.keepAlive);

interface StartBots {
  readonly queryClient: QueryClient;
  /** How many bots to start, or every stopped bot. */
  readonly count: number | undefined;
  readonly hasAccounts: boolean;
  readonly shuffle: boolean;
  /** Called instead of a start when the instance has no accounts yet. */
  readonly onNoAccounts: (count: number | undefined) => void;
}

/** Starts bots from the bot controls. */
export const startBotsAtom = Atom.family((instanceId: string) =>
  botStateAction(
    instanceId,
    Effect.fn("startControlledBots")(function* ({
      count,
      hasAccounts,
      shuffle,
      onNoAccounts,
    }: StartBots) {
      if (!hasAccounts) {
        yield* Effect.sync(() => {
          onNoAccounts(count);
        });
        return [];
      }
      const client = yield* botClient;
      const bots = yield* (
        client === undefined
          ? Effect.succeed([])
          : startBots(client, instanceId, count, shuffle)
      ).pipe(
        withProgressToast({
          loading: () => i18n.t("common:controls.startToast.loading"),
          success: () => i18n.t("common:controls.startToast.success"),
          error: () => i18n.t("common:controls.startToast.error"),
          logError: () => false,
        }),
      );
      yield* Effect.sync(() => {
        reportBotStart(instanceId, bots.length, "controls");
      });
      return bots;
    }),
    () => botStateQueryKeys(instanceId),
  ),
);

/**
 * Starts bots after the controls created their accounts. The account
 * mutation runs it, so it stays outside the bot state queue like before.
 */
export const startGeneratedBotsAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("startGeneratedBots")(function* ({
        count,
        shuffle,
      }: {
        readonly count: number | undefined;
        readonly shuffle: boolean;
      }) {
        const client = yield* botClient;
        if (client === undefined) return;
        const bots = yield* startBots(client, instanceId, count, shuffle);
        yield* Effect.sync(() => {
          reportBotStart(instanceId, bots.length, "controls");
        });
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

interface BotGroupChange {
  readonly queryClient: QueryClient;
  readonly botIds: string[];
}

/** Stops the given bots from the bot controls. */
export const stopBotsAtom = Atom.family((instanceId: string) =>
  botStateAction(
    instanceId,
    Effect.fn("stopControlledBots")(function* ({ botIds }: BotGroupChange) {
      const client = yield* botClient;
      const bots = yield* (
        client === undefined
          ? Effect.succeed([])
          : setDesiredState(client, instanceId, botIds, BotDesiredState.STOPPED)
      ).pipe(
        withProgressToast({
          loading: () => i18n.t("common:controls.stopToast.loading"),
          success: () => i18n.t("common:controls.stopToast.success"),
          error: () => i18n.t("common:controls.stopToast.error"),
          logError: () => false,
        }),
      );
      if (bots.length > 0)
        yield* Effect.sync(() => {
          captureEvent("bot_stop_completed", { bot_count: bots.length });
        });
    }),
    () => botStateQueryKeys(instanceId),
  ),
);

/** Restarts the given bots from the bot controls. */
export const restartBotsAtom = Atom.family((instanceId: string) =>
  botStateAction(
    instanceId,
    Effect.fn("restartControlledBots")(function* ({ botIds }: BotGroupChange) {
      const client = yield* botClient;
      if (client === undefined || botIds.length === 0) return;
      const bots = yield* client.restartBots({ instanceId, botIds }).pipe(
        Effect.map((response) => response.bots),
        withProgressToast({
          loading: () => i18n.t("common:controls.restartToast.loading"),
          success: () => i18n.t("common:controls.restartToast.success"),
          error: () => i18n.t("common:controls.restartToast.error"),
          logError: () => false,
        }),
      );
      if (bots.length > 0)
        yield* Effect.sync(() => {
          captureEvent("bot_restart_completed", { bot_count: bots.length });
        });
    }),
    () => botStateQueryKeys(instanceId),
  ),
);

export type BotAction = "start" | "restart" | "stop";

const changeBots = (
  client: BotClient,
  instanceId: string,
  botIds: string[],
  action: BotAction,
) =>
  action === "restart"
    ? client.restartBots({ instanceId, botIds }).pipe(Effect.asVoid)
    : client
        .setBotsDesiredState({
          instanceId,
          botIds,
          desiredState:
            action === "start"
              ? BotDesiredState.RUNNING
              : BotDesiredState.STOPPED,
        })
        .pipe(Effect.asVoid);

/** Starts, restarts, or stops one bot from the bot grid and list menus. */
export const botMenuActionAtom = Atom.family((instanceId: string) =>
  botStateAction(
    instanceId,
    Effect.fn("changeBotFromMenu")(
      function* ({
        botId,
        action,
      }: {
        readonly queryClient: QueryClient;
        readonly botId: string;
        readonly action: BotAction;
      }) {
        const client = yield* botClient;
        if (client === undefined) return;
        yield* changeBots(client, instanceId, [botId], action);
      },
      (effect, { action }) =>
        effect.pipe(
          Effect.tapError((error) =>
            Console.error(error).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  toast.error(i18n.t(`common:controls.${action}Toast.error`), {
                    description: error.message,
                  });
                }),
              ),
            ),
          ),
        ),
    ),
    () => [
      queryKeys.botStatus(instanceId),
      queryKeys.instanceInfo(instanceId),
      queryKeys.instanceList(),
    ],
  ),
);

export interface BotRef {
  readonly instanceId: string;
  readonly botId: string;
}

/** Starts, restarts, or stops the bot on its own page. */
export const botPowerAtom = Atom.family(({ instanceId, botId }: BotRef) =>
  botStateAction(
    instanceId,
    Effect.fn("changeBotPower")(
      function* ({
        action,
      }: {
        readonly queryClient: QueryClient;
        readonly action: BotAction;
      }) {
        const client = yield* botClient;
        if (client === undefined)
          return yield* BotStateError.make({
            message: i18n.t("common:demoReadOnly"),
          });
        return yield* changeBots(client, instanceId, [botId], action);
      },
      (effect, { action }) =>
        effect.pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              toastError(i18n.t(`common:controls.${action}Toast.error`), error);
            }),
          ),
        ),
    ),
    () => [
      queryKeys.botStatus(instanceId),
      botInfoQueryOptions(instanceId, botId).queryKey,
      queryKeys.instanceInfo(instanceId),
    ],
  ),
);

/** Restarts one failure group from the fleet status. */
export const restartFailureGroupAtom = Atom.family(
  ({ instanceId }: { readonly instanceId: string; readonly groupId: string }) =>
    botStateAction(
      instanceId,
      Effect.fn("restartFailureGroup")(
        function* ({
          botIds,
        }: {
          readonly queryClient: QueryClient;
          readonly botIds: string[];
        }) {
          const client = yield* botClient;
          if (client === undefined) return;
          yield* client.restartBots({ instanceId, botIds });
          // The group often looks the same until the next status poll, so
          // confirm the request right away.
          yield* Effect.sync(() => {
            toast.success(
              i18n.t("instance:fleet.restartRequested", {
                count: botIds.length,
              }),
            );
          });
        },
        Effect.tapError((error) =>
          Effect.sync(() => {
            toast.error(i18n.t("instance:fleet.restartError"), {
              description: error.message,
            });
          }),
        ),
      ),
      () => [queryKeys.botStatus(instanceId)],
    ),
);

/**
 * Starts the first bots from the setup guide. In the demo it fails after the
 * demo notice, as the mutation cache showed it before.
 */
export const setupStartBotsAtom = Atom.family((instanceId: string) =>
  botStateAction(
    instanceId,
    Effect.fn("startSetupBots")(
      function* ({
        count,
        shuffle,
        onStarted,
      }: {
        readonly queryClient: QueryClient;
        readonly count: number;
        readonly shuffle: boolean;
        /** Called when at least one bot started. */
        readonly onStarted: () => void;
      }) {
        const client = yield* botClient;
        if (client === undefined) return yield* DemoReadOnlyError.make({});
        const bots = yield* startBots(client, instanceId, count, shuffle);
        yield* Effect.sync(() => {
          // With no started bot, the connecting card would wait forever.
          if (bots.length === 0) {
            toast.info(i18n.t("instance:setup.start.noneStarted"));
            return;
          }
          onStarted();
          // Count guide starts too, or the first-run funnel misses these users.
          reportBotStart(instanceId, bots.length, "setup_guide");
        });
        return bots;
      },
      (effect) =>
        effect.pipe(
          Effect.tapError((error) =>
            // The app explains demo writes once, for every page.
            isDemoReadOnlyError(error)
              ? Effect.void
              : Effect.sync(() => {
                  toast.error(i18n.t("instance:setup.start.error"), {
                    description: error.message,
                  });
                }),
          ),
          reportDemoWrite,
        ),
    ),
    () => [
      queryKeys.instanceInfo(instanceId),
      queryKeys.botStatus(instanceId),
      queryKeys.instanceList(),
    ],
  ),
);
