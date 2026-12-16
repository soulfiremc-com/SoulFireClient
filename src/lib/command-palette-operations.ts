import { TaggedError as TaggedFailure } from "effect/Schema";
import { createRpcClient } from "@/lib/rpc";
import { Console, Effect, Schema } from "effect";
import { toast } from "sonner";
import { Atom } from "effect/reactivity";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { BotDesiredState, BotService } from "@/generated/soulfire/bot_pb";
import { ScriptService } from "@/generated/soulfire/script_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import { withProgressToast } from "@/lib/atom-toast.ts";
import type { PaletteCommand, PaletteOperation } from "@/lib/command-palette";
import i18n from "@/lib/i18n";
import {
  botStateScope,
  scriptStateKey,
  scriptStateScope,
} from "@/lib/operation-scope.ts";
import { activateScript } from "@/lib/resume-script";
import type { InstanceInfoQueryData } from "@/lib/types";
import { externalCall, ExternalCallError } from "@/lib/external-call.ts";

const BULK_BOT_COMMAND = /^(start|stop|retry)-bots:/u;

/** Revalidate a selected request against the current permitted catalog and targets. */
export function isPaletteOperationAvailable(
  command: PaletteCommand,
  commands: readonly PaletteCommand[],
  project: InstanceInfoQueryData | undefined,
): boolean {
  const operation = command.operation;
  const liveCommand = commands.find((entry) => entry.id === command.id);
  const live = liveCommand?.operation;
  if (
    !operation ||
    !live ||
    !project ||
    command.projectId !== operation.instanceId ||
    liveCommand.projectId !== command.projectId ||
    project.id !== operation.instanceId ||
    live.instanceId !== operation.instanceId ||
    live.kind !== operation.kind ||
    live.action !== operation.action
  )
    return false;
  if (operation.kind === "script")
    return live.kind === "script" && live.scriptId === operation.scriptId;
  if (live.kind !== "bot" || operation.botIds.length === 0) return false;
  const accounts = new Set(
    project.profile.accounts.map((account) => account.profileId),
  );
  const eligible = new Set(live.botIds);
  return operation.botIds.every((id) => accounts.has(id) && eligible.has(id));
}

/** Bulk bot commands change a fixed group of bots, so they need confirmation. */
export function needsPaletteConfirmation(
  command: Pick<PaletteCommand, "id" | "operation">,
): boolean {
  return (
    command.operation?.kind === "bot" &&
    (command.operation.botIds.length > 1 || BULK_BOT_COMMAND.test(command.id))
  );
}

/** An operation that cannot be sent as it is. */
export class PaletteOperationError extends TaggedFailure<
  PaletteOperationError,
  { readonly brand: unique symbol }
>()("PaletteOperationError", {
  message: Schema.String,
}) {}

export function paletteOperationQueryKeys(
  operation: PaletteOperation,
): QueryKey[] {
  const id = operation.instanceId;
  return operation.kind === "bot"
    ? [
        ["bot-status", id],
        ["instance-info", id],
        ["instance-metrics", id],
        ["instance-list"],
      ]
    : [
        ["scripts", id],
        ["script", id, operation.scriptId],
        ["script-status", id, operation.scriptId],
      ];
}

/**
 * Sends one palette operation with the explicit project and target IDs.
 * Succeeds with the number of bots or scripts the server accepted.
 */
export const runPaletteOperation = Effect.fn("runPaletteOperation")(function* (
  operation: PaletteOperation,
) {
  if (!operation.instanceId)
    return yield* PaletteOperationError.make({
      message: "The operation has no project.",
    });
  const transport = yield* (yield* ServerTransport).current;
  if (transport === null)
    return yield* PaletteOperationError.make({
      message: "The operation needs a server.",
    });
  if (operation.kind === "script") {
    if (!operation.scriptId)
      return yield* PaletteOperationError.make({
        message: "The operation has no script.",
      });
    yield* operation.action === "activate"
      ? activateScript(transport, operation.instanceId, operation.scriptId)
      : createRpcClient(ScriptService, transport).deactivateScript({
          instanceId: operation.instanceId,
          scriptId: operation.scriptId,
        });
    return 1;
  }
  // An empty list can mean every bot to the server, so never send one.
  const botIds = [...new Set(operation.botIds.filter(Boolean))];
  if (botIds.length === 0)
    return yield* PaletteOperationError.make({
      message: "The operation has no target bots.",
    });
  const client = createRpcClient(BotService, transport);
  const response = yield* operation.action === "restart"
    ? client.restartBots({ instanceId: operation.instanceId, botIds })
    : client.setBotsDesiredState({
        instanceId: operation.instanceId,
        botIds,
        desiredState:
          operation.action === "start"
            ? BotDesiredState.RUNNING
            : BotDesiredState.STOPPED,
      });
  return response.bots.length;
});

/**
 * Bot operations share the bot controls queue of their project, so palette
 * and page requests run in order. Script operations queue per script.
 */
const paletteOperationScope = (operation: PaletteOperation) =>
  operation.kind === "bot"
    ? botStateScope.run(operation.instanceId)
    : scriptStateScope.run(
        scriptStateKey(operation.instanceId, operation.scriptId),
      );

/** Whether an operation in the same queue is waiting or running. */
export const paletteOperationPendingAtom = (operation: PaletteOperation) =>
  operation.kind === "bot"
    ? botStateScope.pending(operation.instanceId)
    : scriptStateScope.pending(
        scriptStateKey(operation.instanceId, operation.scriptId),
      );

const invalidate = (queryClient: QueryClient, queryKeys: QueryKey[]) =>
  Effect.forEach(
    queryKeys,
    (queryKey) =>
      Effect.promise(() => queryClient.invalidateQueries({ queryKey })),
    { concurrency: "unbounded", discard: true },
  );

/**
 * Runs a palette operation in its queue with a progress toast. It keeps
 * running and refreshes the affected queries after the command menu closes.
 */
export const paletteOperationAtom = appRuntime
  .fn(
    ({
      queryClient,
      operation,
    }: {
      readonly queryClient: QueryClient;
      readonly operation: PaletteOperation;
    }) => {
      const feedback = `common:commandPalette.feedback.${operation.action}`;
      return runPaletteOperation(operation).pipe(
        Effect.ensuring(
          invalidate(queryClient, paletteOperationQueryKeys(operation)),
        ),
        paletteOperationScope(operation),
        withProgressToast({
          loading: () => i18n.t(`${feedback}.loading`),
          success: (count) => i18n.t(`${feedback}.success`, { count }),
          error: () => i18n.t(`${feedback}.error`),
        }),
      );
    },
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

/** TanStack keeps refetch failures in the query state, including when cached data remains. */
export const refreshActiveQueries = Effect.fn("refreshActiveQueries")(
  function* (client: QueryClient) {
    const active = client
      .getQueryCache()
      .findAll({ type: "active" })
      .map((query) => ({
        query,
        previousErrors: query.state.errorUpdateCount,
      }));
    yield* externalCall(() => client.invalidateQueries({ type: "active" }));
    for (const { query, previousErrors } of active) {
      const { error, errorUpdateCount } = query.state;
      if (error !== null && errorUpdateCount > previousErrors)
        return yield* ExternalCallError.make({
          cause: error,
          message: error instanceof Error ? error.message : String(error),
        });
    }
    return undefined;
  },
);

/**
 * Runs a palette action that may fail, such as a navigation or a copy. A
 * failure is logged and shown.
 */
export const paletteActionAtom = Atom.fn(
  (action: Effect.Effect<void, ExternalCallError>) =>
    action.pipe(
      Effect.catchTag("ExternalCallError", (error) =>
        Console.error(error.cause).pipe(
          Effect.andThen(
            Effect.sync(() => {
              toast.error(i18n.t("common:commandPalette.actionError"));
            }),
          ),
        ),
      ),
    ),
  { concurrent: true },
).pipe(Atom.keepAlive);
