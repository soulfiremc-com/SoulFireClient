import { serialAccess } from "@/lib/serial-access.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { Cause, Console, Effect, Result } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import { ClientService } from "@/generated/soulfire/client_pb";
import type { UserRole } from "@/generated/soulfire/common_pb";
import {
  type UserListResponse_User,
  UserService,
} from "@/generated/soulfire/user_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import { reportDemoWrite, withProgressToast } from "@/lib/atom-toast.ts";
import i18n from "@/lib/i18n";
import { setSelfEmail, setSelfUsername } from "@/lib/instance-mutations.ts";
import { createRpcClient } from "@/lib/rpc";
import { startImpersonation } from "@/lib/web-rpc.ts";

const currentTransport = Effect.gen(function* () {
  return yield* (yield* ServerTransport).current;
});

const showDemoNotice = Effect.sync(() => {
  toast.info(i18n.t("common:demoReadOnly"));
});

const invalidate = (queryClient: QueryClient, queryKey: QueryKey) =>
  Effect.promise(() => queryClient.invalidateQueries({ queryKey }));

interface SelfProfileUpdate {
  readonly queryClient: QueryClient;
  readonly clientDataQueryKey: QueryKey;
  readonly value: string;
}

const selfProfileAtom = (
  name: string,
  write: typeof setSelfUsername | typeof setSelfEmail,
) => {
  // Saves of one field run in order, like the scoped mutation did.
  const queue = serialAccess();
  return appRuntime
    .fn(
      Effect.fn(name)(
        function* ({
          queryClient,
          clientDataQueryKey,
          value,
        }: SelfProfileUpdate) {
          const transport = yield* currentTransport;
          yield* write(value, transport, queryClient, clientDataQueryKey).pipe(
            reportDemoWrite,
            // A taken name or email is expected, so only other failures are
            // logged.
            Effect.tapError((error) =>
              ConnectError.from(error).code === Code.AlreadyExists
                ? Effect.void
                : Console.error(error),
            ),
          );
        },
        (effect, { queryClient, clientDataQueryKey }) =>
          effect.pipe(
            Effect.ensuring(invalidate(queryClient, clientDataQueryKey)),
            queue,
          ),
      ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);
};

/**
 * Saves the signed-in user's username. The caller shows the result. A failure
 * other than a conflict is logged.
 */
export const selfUsernameAtom = selfProfileAtom(
  "setSelfUsername",
  setSelfUsername,
);

/**
 * Saves the signed-in user's email. The caller shows the result. A failure
 * other than a conflict is logged.
 */
export const selfEmailAtom = selfProfileAtom("setSelfEmail", setSelfEmail);

export type AccessTokenKind = "api" | "webdav";

/**
 * Generates an API or WebDAV token for the signed-in user. `onGenerated`
 * receives the token before the success toast shows.
 */
export const accessTokenAtom = Atom.family((kind: AccessTokenKind) =>
  appRuntime
    .fn(
      Effect.fn("generateAccessToken")(function* ({
        onGenerated,
      }: {
        readonly onGenerated: (token: string) => void;
      }) {
        const transport = yield* currentTransport;
        if (transport === null) {
          yield* showDemoNotice;
          return;
        }
        const clientService = createRpcClient(ClientService, transport);
        const generate: Effect.Effect<{ token: string }, ConnectError> =
          kind === "webdav"
            ? clientService.generateWebDAVToken({})
            : clientService.generateAPIToken({});
        yield* generate.pipe(
          Effect.tap((response) =>
            Effect.sync(() => {
              onGenerated(response.token);
            }),
          ),
          withProgressToast({
            loading: () => i18n.t("common:access.token.generating"),
            success: () => i18n.t("common:access.token.success"),
            error: (error) => ({
              message: i18n.t("common:access.token.error"),
              description: ConnectError.from(error).rawMessage,
            }),
          }),
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/**
 * Signs in as another user. `openDashboard` reloads the dashboard as that
 * user. Every failure, including a failed navigation, shows one toast.
 */
export const impersonateUserAtom = appRuntime
  .fn(
    Effect.fn("impersonateUser")(
      function* ({
        userId,
        openDashboard,
      }: {
        readonly userId: string;
        readonly openDashboard: () => Promise<void>;
      }) {
        const transport = yield* currentTransport;
        if (transport === null) {
          yield* showDemoNotice;
          return;
        }
        const token = yield* createRpcClient(
          UserService,
          transport,
        ).generateUserAPIToken({ id: userId });
        yield* Effect.sync(() => {
          startImpersonation(token.token);
        });
        yield* Effect.promise(openDashboard);
      },
      Effect.catchCause((cause) =>
        cause.pipe(
          Cause.squash,
          Console.error,
          Effect.andThen(
            Effect.sync(() => {
              toast.error(i18n.t("admin:users.impersonateToast.error"));
            }),
          ),
        ),
      ),
    ),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

export type UserBatchAction = "remove" | "invalidate";

const batchToastKeys = {
  remove: "users.removeToast",
  invalidate: "users.invalidateToast",
} as const;

/**
 * Removes users or signs them out, one request per user. One failure neither
 * stops the others nor hides which users succeeded. It resolves with the IDs
 * that succeeded, so failed rows can stay selected for a retry.
 */
export const userBatchAtom = Atom.family((action: UserBatchAction) =>
  appRuntime
    .fn(
      Effect.fn("runUserBatch")(function* ({
        queryClient,
        usersQueryKey,
        users,
      }: {
        readonly queryClient: QueryClient;
        readonly usersQueryKey: QueryKey;
        readonly users: readonly UserListResponse_User[];
      }) {
        const transport = yield* currentTransport;
        if (transport === null) {
          yield* showDemoNotice;
          return new Set<string>();
        }
        const keys = batchToastKeys[action];
        const toastId = yield* Effect.sync(() =>
          toast.loading(i18n.t(`admin:${keys}.loading`)),
        );
        const userService = createRpcClient(UserService, transport);
        const changeUser = (id: string): Effect.Effect<unknown, ConnectError> =>
          action === "remove"
            ? userService.deleteUser({ id })
            : userService.invalidateSessions({ id });
        const results = yield* Effect.forEach(
          users,
          (user) => changeUser(user.id).pipe(Effect.as(user.id), Effect.result),
          { concurrency: "unbounded" },
        ).pipe(Effect.ensuring(invalidate(queryClient, usersQueryKey)));

        const succeeded = new Set<string>();
        let failed = 0;
        for (const result of results) {
          if (Result.isSuccess(result)) {
            succeeded.add(result.success);
          } else {
            failed += 1;
            yield* Console.error(result.failure);
          }
        }
        yield* Effect.sync(() => {
          if (failed === 0) {
            toast.success(
              i18n.t(`admin:${keys}.success`, { count: succeeded.size }),
              {
                id: toastId,
              },
            );
          } else if (succeeded.size === 0) {
            toast.error(i18n.t(`admin:${keys}.error`, { count: failed }), {
              id: toastId,
            });
          } else {
            toast.warning(
              i18n.t(`admin:${keys}.partial`, {
                succeeded: succeeded.size,
                failed,
                total: users.length,
              }),
              { id: toastId },
            );
          }
        });
        return succeeded;
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

const isProfileConflict = (error: unknown) =>
  ConnectError.from(error).code === Code.AlreadyExists;

export interface ManagedUserValues {
  readonly username: string;
  readonly email: string;
  readonly role: UserRole;
}

/**
 * Adds a user, or updates the user with the given ID. `onSaved` runs when
 * the server saved the user, or at once in the demo, which cannot save it.
 */
export const manageUserAtom = Atom.family(
  (
    target:
      | { readonly mode: "add" }
      | { readonly mode: "edit"; readonly id: string },
  ) =>
    appRuntime
      .fn(
        Effect.fn("saveManagedUser")(
          function* ({
            values,
            onSaved,
          }: {
            readonly queryClient: QueryClient;
            readonly usersQueryKey: QueryKey;
            readonly values: ManagedUserValues;
            readonly onSaved: () => void;
          }) {
            const transport = yield* currentTransport;
            if (transport === null) {
              yield* showDemoNotice;
              yield* Effect.sync(onSaved);
              return;
            }
            const userService = createRpcClient(UserService, transport);
            const user = {
              username: values.username,
              email: values.email,
              role: values.role,
            };
            const save: Effect.Effect<unknown, ConnectError> =
              target.mode === "add"
                ? userService.createUser(user)
                : userService.updateUser({ id: target.id, ...user });
            yield* save.pipe(
              Effect.tap(() => Effect.sync(onSaved)),
              withProgressToast({
                loading: () =>
                  target.mode === "add"
                    ? i18n.t("admin:users.addToast.loading")
                    : i18n.t("admin:users.updateToast.loading"),
                success: () =>
                  target.mode === "add"
                    ? i18n.t("admin:users.addToast.success")
                    : i18n.t("admin:users.updateToast.success"),
                error: (error) => {
                  if (isProfileConflict(error))
                    return i18n.t("admin:users.profileConflict");
                  return target.mode === "add"
                    ? i18n.t("admin:users.addToast.error")
                    : i18n.t("admin:users.updateToast.error");
                },
                logError: (error) => !isProfileConflict(error),
              }),
            );
          },
          (effect, { queryClient, usersQueryKey }) =>
            Effect.ensuring(effect, invalidate(queryClient, usersQueryKey)),
        ),
        { concurrent: true },
      )
      .pipe(Atom.keepAlive),
);
