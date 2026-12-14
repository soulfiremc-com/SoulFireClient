import { TaggedError as TaggedFailure } from "effect/Schema";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { Console, Effect, Schema, Semaphore } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import { ConnectError } from "@connectrpc/connect";
import { type BotDesiredState, BotService } from "@/generated/soulfire/bot_pb";
import { InstanceService } from "@/generated/soulfire/instance_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import {
  reportDemoWrite,
  withMutationToast,
  withProgressToast,
} from "@/lib/atom-toast.ts";
import { toastDemoReadOnly, toastError } from "@/lib/error-toast.ts";
import i18n from "@/lib/i18n";
import {
  DemoReadOnlyError,
  setInstanceConfigFull,
  setInstanceFriendlyName,
  setInstanceIcon,
} from "@/lib/instance-mutations.ts";
import { createInstanceNameSchema } from "@/lib/instance-name.ts";
import { captureEvent } from "@/lib/posthog.ts";
import { desktop } from "@/lib/desktop.ts";
import { parseProfileFile } from "@/lib/profile-file.ts";
import { createRpcClient } from "@/lib/rpc";
import type { ProfileRoot } from "@/lib/types.ts";

const currentTransport = Effect.gen(function* () {
  return yield* (yield* ServerTransport).current;
});

const showDemoNotice = Effect.sync(() => {
  toast.info(i18n.t("common:demoReadOnly"));
});

const invalidate = (queryClient: QueryClient, ...queryKeys: QueryKey[]) =>
  Effect.forEach(
    queryKeys,
    (queryKey) =>
      Effect.promise(() => queryClient.invalidateQueries({ queryKey })),
    { concurrency: "unbounded", discard: true },
  );

/** A profile file that could not be read, picked, saved, or parsed. */
export class ProfileFileError extends TaggedFailure<
  ProfileFileError,
  { readonly brand: unique symbol }
>()("ProfileFileError", {
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const profileFileError = (cause: unknown) =>
  ProfileFileError.make({
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  });

const fromFileAccess = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: profileFileError });

// The form already validated the name with localized messages, so this
// decode only trims it.
const decodeInstanceName = (name: string) =>
  Schema.decodeEffect(
    createInstanceNameSchema({
      required: i18n.t("common:instanceName.required"),
      max: i18n.t("common:instanceName.max"),
      singleLine: i18n.t("common:instanceName.singleLine"),
    }),
  )(name);

interface InstanceListUpdate {
  readonly queryClient: QueryClient;
  readonly instanceListQueryKey: QueryKey;
}

/**
 * Starts or stops every bot of a listed instance. Each request shows its own
 * toast and refreshes the instance list when it settles.
 */
export const instanceListBotStateAtom = appRuntime
  .fn(
    Effect.fn("setListedInstanceBotState")(
      function* ({
        instanceId,
        desiredState,
        action,
      }: InstanceListUpdate & {
        readonly instanceId: string;
        readonly desiredState: BotDesiredState;
        readonly action: "start" | "stop";
      }) {
        const transport = yield* currentTransport;
        if (transport === null) {
          yield* showDemoNotice;
          return;
        }
        const botService = createRpcClient(BotService, transport);
        yield* Effect.gen(function* () {
          const list = yield* botService.getBotList({ instanceId });
          return yield* botService.setBotsDesiredState({
            instanceId,
            botIds: list.bots
              .filter((bot) => bot.status?.desiredState !== desiredState)
              .map((bot) => bot.profileId),
            desiredState,
          });
        }).pipe(
          withProgressToast({
            loading: () => i18n.t(`common:controls.${action}Toast.loading`),
            success: () => i18n.t(`common:controls.${action}Toast.success`),
            error: () => i18n.t(`common:controls.${action}Toast.error`),
          }),
        );
      },
      (effect, { queryClient, instanceListQueryKey }) =>
        Effect.ensuring(effect, invalidate(queryClient, instanceListQueryKey)),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

/**
 * Copies an instance. It resolves with the new instance, or `undefined` in
 * the demo, which cannot save it.
 */
export const duplicateInstanceAtom = appRuntime
  .fn(
    Effect.fn("duplicateInstance")(
      function* ({
        sourceId,
        friendlyName,
      }: InstanceListUpdate & {
        readonly sourceId: string;
        readonly friendlyName: string;
      }) {
        const transport = yield* currentTransport;
        if (transport === null) {
          yield* showDemoNotice;
          return undefined;
        }
        const name = yield* decodeInstanceName(friendlyName);
        return yield* createRpcClient(InstanceService, transport)
          .duplicateInstance({ id: sourceId, friendlyName: name })
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                captureEvent("instance_duplicated");
              }),
            ),
            withProgressToast({
              loading: () =>
                i18n.t(
                  "common:dialog.duplicateInstance.duplicateToast.loading",
                ),
              success: () =>
                i18n.t(
                  "common:dialog.duplicateInstance.duplicateToast.success",
                ),
              error: () =>
                i18n.t("common:dialog.duplicateInstance.duplicateToast.error"),
            }),
          );
      },
      (effect, { queryClient, instanceListQueryKey }) =>
        Effect.ensuring(effect, invalidate(queryClient, instanceListQueryKey)),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

/** Deletes an instance from the instance list page. */
export const deleteListedInstanceAtom = appRuntime
  .fn(
    Effect.fn("deleteListedInstance")(
      function* ({
        instanceId,
      }: InstanceListUpdate & { readonly instanceId: string }) {
        const transport = yield* currentTransport;
        if (transport === null) {
          yield* showDemoNotice;
          return;
        }
        yield* createRpcClient(InstanceService, transport)
          .deleteInstance({ id: instanceId })
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                captureEvent("instance_deleted");
              }),
            ),
            withProgressToast({
              loading: () =>
                i18n.t("common:instanceSidebar.deleteToast.loading"),
              success: () =>
                i18n.t("common:instanceSidebar.deleteToast.success"),
              error: () => i18n.t("common:instanceSidebar.deleteToast.error"),
            }),
          );
      },
      (effect, { queryClient, instanceListQueryKey }) =>
        Effect.ensuring(effect, invalidate(queryClient, instanceListQueryKey)),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

/**
 * Deletes the open instance from its sidebar menu. One atom per instance
 * gives each project's dialog its own pending state.
 */
export const deleteInstanceAtom = Atom.family((instanceId: string) => {
  const deleteInstance = Effect.fn("deleteInstance")(function* () {
    const transport = yield* currentTransport;
    if (transport === null) {
      yield* Effect.sync(toastDemoReadOnly);
      return yield* DemoReadOnlyError.make({});
    }
    return yield* createRpcClient(InstanceService, transport)
      .deleteInstance({ id: instanceId })
      .pipe(
        Effect.asVoid,
        withMutationToast({
          loading: () => i18n.t("common:instanceSidebar.deleteToast.loading"),
          success: () => i18n.t("common:instanceSidebar.deleteToast.success"),
          error: () => i18n.t("common:instanceSidebar.deleteToast.error"),
        }),
      );
  });
  return appRuntime
    .fn(
      ({ queryClient, instanceListQueryKey }: InstanceListUpdate) =>
        deleteInstance().pipe(
          Effect.ensuring(invalidate(queryClient, instanceListQueryKey)),
        ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);
});

/** Creates an instance. It resolves with the new instance, or `undefined` in the demo. */
export const createInstanceAtom = appRuntime
  .fn(
    Effect.fn("createInstance")(
      function* ({
        friendlyName,
      }: InstanceListUpdate & { readonly friendlyName: string }) {
        const transport = yield* currentTransport;
        if (transport === null) {
          yield* showDemoNotice;
          return undefined;
        }
        return yield* decodeInstanceName(friendlyName).pipe(
          Effect.flatMap((name) =>
            createRpcClient(InstanceService, transport).createInstance({
              friendlyName: name,
            }),
          ),
          Effect.tap(() =>
            Effect.sync(() => {
              captureEvent("instance_created");
            }),
          ),
          withProgressToast({
            loading: () =>
              i18n.t("common:dialog.createInstance.createToast.loading"),
            success: () =>
              i18n.t("common:dialog.createInstance.createToast.success"),
            error: (error) => ({
              message: i18n.t("common:dialog.createInstance.createToast.error"),
              description: ConnectError.from(error).rawMessage,
            }),
          }),
        );
      },
      (effect, { queryClient, instanceListQueryKey }) =>
        Effect.ensuring(effect, invalidate(queryClient, instanceListQueryKey)),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

/**
 * Creates the first project on a new local server. It succeeds with
 * `undefined` in demo mode. A failure is logged and shown.
 */
export const createFirstProjectAtom = appRuntime
  .fn(
    Effect.fn("createFirstProject")(function* ({
      queryClient,
      instanceListQueryKey,
      friendlyName,
    }: InstanceListUpdate & { readonly friendlyName: string }) {
      const transport = yield* currentTransport;
      if (transport === null) return undefined;
      const created = yield* createRpcClient(InstanceService, transport)
        .createInstance({ friendlyName })
        .pipe(
          Effect.tapError((error) =>
            Console.error(error).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  toast.error(i18n.t("common:firstProject.error"), {
                    description: ConnectError.from(error).rawMessage,
                  });
                }),
              ),
            ),
          ),
        );
      yield* Effect.sync(() => {
        captureEvent("instance_created", { source: "first_run" });
      });
      yield* invalidate(queryClient, instanceListQueryKey);
      return created;
    }),
  )
  .pipe(Atom.keepAlive);

interface InstanceInfoUpdate extends InstanceListUpdate {
  readonly instanceInfoQueryKey: QueryKey;
}

/**
 * Renames an instance. Renames of one instance run in order, and both the
 * instance and the instance list refresh after each one. It resolves with the
 * saved name, or `undefined` when the trimmed name did not change.
 */
export const instanceFriendlyNameAtom = Atom.family((instanceId: string) => {
  const queue = Semaphore.makeUnsafe(1);
  return appRuntime
    .fn(
      Effect.fn("setInstanceFriendlyName")(function* ({
        queryClient,
        instanceInfoQueryKey,
        instanceListQueryKey,
        friendlyName,
        current,
      }: InstanceInfoUpdate & {
        readonly friendlyName: string;
        readonly current: string;
      }) {
        const name = yield* decodeInstanceName(friendlyName);
        if (name === current) return undefined;
        const transport = yield* currentTransport;
        yield* setInstanceFriendlyName(
          name,
          { id: instanceId },
          transport,
          queryClient,
          instanceInfoQueryKey,
          instanceListQueryKey,
        ).pipe(
          reportDemoWrite,
          Effect.ensuring(
            invalidate(queryClient, instanceInfoQueryKey, instanceListQueryKey),
          ),
        );
        return name;
      }, Semaphore.withPermit(queue)),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);
});

/** Changes an instance icon. Changes of one instance run in order. */
export const instanceIconAtom = Atom.family((instanceId: string) => {
  const queue = Semaphore.makeUnsafe(1);
  return appRuntime
    .fn(
      Effect.fn("setInstanceIcon")(
        function* ({
          queryClient,
          instanceInfoQueryKey,
          instanceListQueryKey,
          icon,
        }: InstanceInfoUpdate & { readonly icon: string }) {
          const transport = yield* currentTransport;
          yield* setInstanceIcon(
            icon,
            { id: instanceId },
            transport,
            queryClient,
            instanceInfoQueryKey,
            instanceListQueryKey,
          ).pipe(
            reportDemoWrite,
            Effect.tapError((error) =>
              Effect.sync(() => {
                toastError(i18n.t("common:instanceIcon.saveError"), error);
              }),
            ),
          );
        },
        (effect, { queryClient, instanceInfoQueryKey, instanceListQueryKey }) =>
          effect.pipe(
            Effect.ensuring(
              invalidate(
                queryClient,
                instanceInfoQueryKey,
                instanceListQueryKey,
              ),
            ),
            Semaphore.withPermit(queue),
          ),
      ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);
});

/** Replaces the whole instance config with an imported profile. */
export const importProfileAtom = Atom.family((instanceId: string) => {
  const queue = Semaphore.makeUnsafe(1);
  return appRuntime
    .fn(
      Effect.fn("importInstanceProfile")(
        function* ({
          queryClient,
          instanceInfoQueryKey,
          profile,
        }: {
          readonly queryClient: QueryClient;
          readonly instanceInfoQueryKey: QueryKey;
          readonly profile: ProfileRoot;
        }) {
          const transport = yield* currentTransport;
          yield* setInstanceConfigFull(
            profile,
            { id: instanceId },
            transport,
            queryClient,
            instanceInfoQueryKey,
          ).pipe(
            withMutationToast({
              loading: () =>
                i18n.t("common:instanceSidebar.loadProfileToast.loading"),
              success: () =>
                i18n.t("common:instanceSidebar.loadProfileToast.success"),
              error: () =>
                i18n.t("common:instanceSidebar.loadProfileToast.error"),
            }),
          );
        },
        (effect, { queryClient, instanceInfoQueryKey }) =>
          effect.pipe(
            Effect.ensuring(invalidate(queryClient, instanceInfoQueryKey)),
            Semaphore.withPermit(queue),
          ),
      ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);
});

const desktopProfileDir = Effect.gen(function* () {
  const configDir = yield* fromFileAccess(() => desktop.path.appConfigDir());
  return yield* fromFileAccess(() =>
    desktop.path.resolve(configDir, "profile"),
  );
});

/** Reads a profile from the desktop app's profile folder. */
export const readDesktopProfile = (fileName: string) =>
  Effect.gen(function* () {
    const configDir = yield* fromFileAccess(() => desktop.path.appConfigDir());
    const filePath = yield* fromFileAccess(() =>
      desktop.path.resolve(configDir, "profile", fileName),
    );
    return yield* fromFileAccess(() => desktop.fs.readTextFile(filePath));
  });

/** Reads a desktop file, such as one picked in the open dialog. */
export const readDesktopFile = (filePath: string) =>
  fromFileAccess(() => desktop.fs.readTextFile(filePath));

/** Reads a file the user picked in the browser. */
export const readBrowserFile = (file: File) =>
  fromFileAccess(() => file.text());

/**
 * Reads and parses a profile file. It fails after a toast when the file
 * cannot be read or is not a profile.
 */
export const readProfileAtom = appRuntime
  .fn(
    Effect.fn("readProfileFile")(
      function* (readFile: Effect.Effect<string, ProfileFileError>) {
        const content = yield* readFile;
        return yield* Effect.try({
          try: () => parseProfileFile(content),
          catch: profileFileError,
        });
      },
      Effect.tapError((error) =>
        Console.error(error).pipe(
          Effect.andThen(
            Effect.sync(() => {
              toast.error(
                i18n.t("common:instanceSidebar.loadProfileToast.error"),
              );
            }),
          ),
        ),
      ),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

/**
 * Opens the desktop file dialog in the profile folder. It resolves with the
 * picked file, or `undefined` when the user closed the dialog or it failed.
 */
export const pickDesktopProfileAtom = appRuntime
  .fn(
    Effect.fn("pickDesktopProfile")(
      function* () {
        const profileDir = yield* desktopProfileDir;
        yield* fromFileAccess(() =>
          desktop.fs.mkdir(profileDir, { recursive: true }),
        );
        const selected = yield* fromFileAccess(() =>
          desktop.dialog.open({
            title: i18n.t("common:instanceSidebar.loadProfile"),
            filters: [
              {
                name: i18n.t("common:instanceSidebar.configurationFileType"),
                extensions: ["json"],
              },
            ],
            defaultPath: profileDir,
            multiple: false,
            directory: false,
          }),
        );
        if (!selected || Array.isArray(selected)) return undefined;
        return selected;
      },
      Effect.catchTag("ProfileFileError", (error) =>
        Console.error(error).pipe(Effect.as(undefined)),
      ),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

/** Saves a serialized profile through the desktop save dialog. */
export const saveDesktopProfileAtom = appRuntime
  .fn(
    Effect.fn("saveDesktopProfile")(
      function* (data: string) {
        const profileDir = yield* desktopProfileDir;
        yield* fromFileAccess(() =>
          desktop.fs.mkdir(profileDir, { recursive: true }),
        );
        const defaultPath = yield* fromFileAccess(() =>
          desktop.path.resolve(profileDir, "soulfire-configuration.json"),
        );
        const selected = yield* fromFileAccess(() =>
          desktop.dialog.save({
            title: i18n.t("common:instanceSidebar.saveProfile"),
            filters: [
              {
                name: i18n.t("common:instanceSidebar.configurationFileType"),
                extensions: ["json"],
              },
            ],
            defaultPath,
          }),
        );

        // The user closed the save dialog without picking a file.
        // The desktop app adds a missing .json extension itself.
        if (!selected) return;

        yield* fromFileAccess(() => desktop.fs.writeTextFile(selected, data));
        yield* Effect.sync(() => {
          toast.success(i18n.t("common:instanceSidebar.profileSaved"));
        });
      },
      Effect.catchTag("ProfileFileError", (error) =>
        Console.error(error).pipe(
          Effect.andThen(
            Effect.sync(() => {
              toast.error(i18n.t("common:instanceSidebar.profileSaveError"));
            }),
          ),
        ),
      ),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);
