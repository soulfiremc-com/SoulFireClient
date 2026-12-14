import type { JsonValue } from "@bufbuild/protobuf";
import type { ConnectError } from "@connectrpc/connect";
import type { QueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import type { SettingsDefinition } from "@/generated/soulfire/common_pb";
import {
  appRuntime,
  ServerTransport,
  type ServerTransportError,
} from "@/lib/atom-runtime.ts";
import { reportDemoWrite } from "@/lib/atom-toast.ts";
import i18n from "@/lib/i18n";
import {
  type DemoReadOnlyError,
  isDemoReadOnlyError,
  removeBotConfigEntry,
  updateBotConfigEntry,
  updateInstanceConfigEntry,
  updateServerConfigEntry,
} from "@/lib/instance-mutations.ts";
import {
  settingScope,
  settingScopeKey,
  type SettingTarget,
} from "@/lib/operation-scope.ts";
import { queryKeys } from "@/lib/query-keys.ts";

/** Saves one setting value. Fields get it as a prop, so stories can replace it. */
export type SettingSave = (
  namespace: string,
  key: string,
  value: JsonValue,
) => Effect.Effect<void, SettingWriteError, ServerTransport>;

export type SettingWriteError =
  | ConnectError
  | DemoReadOnlyError
  | ServerTransportError;

const targetQueryKey = (target: SettingTarget) =>
  target.type === "server"
    ? queryKeys.serverInfo()
    : queryKeys.instanceInfo(target.instanceId);

const currentTransport = Effect.gen(function* () {
  return yield* (yield* ServerTransport).current;
});

/** Saves setting values of a target with an optimistic cache edit. */
export const saveSetting =
  (queryClient: QueryClient, target: SettingTarget): SettingSave =>
  (namespace, key, value) =>
    Effect.gen(function* () {
      const transport = yield* currentTransport;
      const queryKey = targetQueryKey(target);
      switch (target.type) {
        case "server": {
          return yield* updateServerConfigEntry(
            namespace,
            key,
            value,
            transport,
            queryClient,
            queryKey,
          );
        }
        case "instance": {
          return yield* updateInstanceConfigEntry(
            namespace,
            key,
            value,
            { id: target.instanceId },
            transport,
            queryClient,
            queryKey,
          );
        }
        case "bot": {
          return yield* updateBotConfigEntry(
            namespace,
            key,
            value,
            target.instanceId,
            target.botId,
            transport,
            queryClient,
            queryKey,
          );
        }
        default: {
          return target satisfies never;
        }
      }
    });

/** Removes a bot override, so the bot uses the inherited value again. */
export const resetBotSetting = (
  queryClient: QueryClient,
  target: Extract<SettingTarget, { type: "bot" }>,
  namespace: string,
  key: string,
) =>
  Effect.gen(function* () {
    const transport = yield* currentTransport;
    yield* removeBotConfigEntry(
      namespace,
      key,
      target.instanceId,
      target.botId,
      transport,
      queryClient,
      targetQueryKey(target),
    );
  });

/** The name the save error toast shows for a setting. */
export function settingDisplayName(
  definition: SettingsDefinition | undefined,
  identifier: string,
) {
  const type = definition?.type;
  const name =
    type?.case === "minMax"
      ? [type.value.minEntry?.uiName, type.value.maxEntry?.uiName]
          .filter(Boolean)
          .join(" / ")
      : type?.value?.uiName;
  return name || identifier;
}

/**
 * How a write changes a setting. A `value` edit comes from a settings field:
 * in the demo the field keeps the value for the session, so the refused write
 * is not a failure. A `toggle` or `reset` shows the demo notice and fails.
 */
export type SettingAction = "value" | "toggle" | "reset";

export interface SettingWriteKey {
  readonly target: SettingTarget;
  readonly namespace: string;
  readonly key: string;
  readonly action: SettingAction;
}

export interface SettingWrite {
  readonly queryClient: QueryClient;
  /** The setting name for the error toast, from `settingDisplayName`. */
  readonly name: string;
  readonly write: Effect.Effect<void, SettingWriteError, ServerTransport>;
}

/**
 * Writes one setting. All writes to a setting run in order in
 * `settingScope`, and the target's info reloads after each one, before the
 * next write starts. The atoms stay alive, so a save finishes after its field
 * unmounts.
 */
export const settingWriteAtom = Atom.family(
  ({ target, namespace, key, action }: SettingWriteKey) =>
    appRuntime
      .fn(
        Effect.fn("writeSetting")(function* ({
          queryClient,
          name,
          write,
        }: SettingWrite) {
          yield* write.pipe(
            action === "value"
              ? Effect.catchIf(isDemoReadOnlyError, () => Effect.void)
              : reportDemoWrite,
            Effect.tapError((error) =>
              isDemoReadOnlyError(error)
                ? Effect.void
                : Effect.sync(() => {
                    toast.error(
                      i18n.t("common:settingsPage.saveError", { name }),
                      { id: `setting-save:${namespace}:${key}` },
                    );
                  }),
            ),
            Effect.ensuring(
              Effect.promise(() =>
                queryClient.invalidateQueries({
                  queryKey: targetQueryKey(target),
                }),
              ),
            ),
            settingScope.run(settingScopeKey(target, namespace, key)),
          );
        }),
        { concurrent: true },
      )
      .pipe(Atom.keepAlive),
);
