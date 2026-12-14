import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { Console, Effect, Result } from "effect";
import { Atom } from "effect/reactivity";
import { type ExternalToast, toast } from "sonner";
import {
  botStateQueryKeys,
  startGeneratedBots,
} from "@/components/bot-state-atoms.ts";
import { keepExistingAccountState } from "@/lib/account-list.ts";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import { reportDemoWrite, withMutationToast } from "@/lib/atom-toast.ts";
import { getConnectionErrorKind } from "@/lib/connection-errors.ts";
import type { CredentialLoginResult } from "@/lib/credential-login-stream.ts";
import i18n from "@/lib/i18n";
import {
  addInstanceAccountsBatch,
  applyGeneratedAccounts,
  removeInstanceAccountsBatch,
} from "@/lib/instance-mutations.ts";
import { instanceAccountsScope } from "@/lib/operation-scope.ts";
import { captureEvent } from "@/lib/posthog.ts";
import { queryKeys } from "@/lib/query-keys.ts";
import type {
  GenerateAccountsMode,
  InstanceInfoQueryData,
  ProfileAccount,
} from "@/lib/types.ts";

const currentTransport = Effect.gen(function* () {
  return yield* (yield* ServerTransport).current;
});

const invalidate = (queryClient: QueryClient, keys: QueryKey[]) =>
  Effect.forEach(
    keys,
    (queryKey) =>
      Effect.promise(() => queryClient.invalidateQueries({ queryKey })),
    { concurrency: "unbounded", discard: true },
  );

/**
 * Runs an account change in the instance's account queue and refreshes the
 * queries before the next change starts, like a mutation scope.
 */
const inAccountQueue =
  (instanceId: string, queryClient: QueryClient, keys: QueryKey[]) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.ensuring(invalidate(queryClient, keys)),
      instanceAccountsScope.run(instanceId),
    );

/** Saved accounts when the write starts, so a slow sign-in uses fresh data. */
const savedAccounts = (queryClient: QueryClient, instanceId: string) =>
  Effect.sync(
    () =>
      queryClient.getQueryData<InstanceInfoQueryData>(
        queryKeys.instanceInfo(instanceId),
      )?.profile.accounts ?? [],
  );

const writeGeneratedAccounts = (
  queryClient: QueryClient,
  instanceId: string,
  newAccounts: ProfileAccount[],
  mode: GenerateAccountsMode,
) =>
  Effect.gen(function* () {
    const transport = yield* currentTransport;
    yield* applyGeneratedAccounts(
      newAccounts,
      mode,
      { id: instanceId },
      transport,
      queryClient,
      queryKeys.instanceInfo(instanceId),
    );
  });

/** Adds accounts and keeps the state of accounts the project already has. */
const addAccounts = (
  queryClient: QueryClient,
  instanceId: string,
  accounts: ProfileAccount[],
) =>
  Effect.gen(function* () {
    const transport = yield* currentTransport;
    const existing = yield* savedAccounts(queryClient, instanceId);
    yield* addInstanceAccountsBatch(
      keepExistingAccountState(existing, accounts),
      { id: instanceId },
      transport,
      queryClient,
      queryKeys.instanceInfo(instanceId),
    );
  }).pipe(
    inAccountQueue(instanceId, queryClient, [
      queryKeys.instanceInfo(instanceId),
    ]),
    reportDemoWrite,
  );

interface GeneratedAccounts {
  readonly queryClient: QueryClient;
  readonly newAccounts: ProfileAccount[];
  readonly mode: GenerateAccountsMode;
}

/** Saves generated accounts from the accounts page. */
export const generateAccountsAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("generateAccounts")(function* ({
        queryClient,
        newAccounts,
        mode,
      }: GeneratedAccounts) {
        yield* Effect.gen(function* () {
          const existing =
            mode === "REPLACE_ALL"
              ? []
              : yield* savedAccounts(queryClient, instanceId);
          const accounts =
            mode === "REPLACE_ALL"
              ? newAccounts
              : keepExistingAccountState(existing, newAccounts);
          yield* writeGeneratedAccounts(
            queryClient,
            instanceId,
            accounts,
            mode,
          );
        }).pipe(
          inAccountQueue(instanceId, queryClient, [
            queryKeys.instanceInfo(instanceId),
          ]),
          reportDemoWrite,
        );
        yield* Effect.sync(() => {
          captureEvent("accounts_generated", {
            account_count: newAccounts.length,
            generation_mode: mode,
          });
        });
      }),
      { concurrent: true },
    )
    // A write finishes even when its component unmounts.
    .pipe(Atom.keepAlive),
);

/**
 * Saves accounts generated from the bot controls, then starts the bots the
 * user asked for before the instance had accounts.
 */
export const generateControlAccountsAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("generateControlAccounts")(function* ({
        queryClient,
        newAccounts,
        mode,
        start,
        onSettled,
      }: GeneratedAccounts & {
        /** The bots to start once the accounts are saved, if any. */
        readonly start:
          | { readonly count: number | undefined; readonly shuffle: boolean }
          | undefined;
        readonly onSettled: () => void;
      }) {
        yield* writeGeneratedAccounts(
          queryClient,
          instanceId,
          newAccounts,
          mode,
        ).pipe(
          Effect.andThen(
            start === undefined
              ? Effect.void
              : startGeneratedBots(instanceId, start.count, start.shuffle),
          ),
          Effect.ensuring(Effect.sync(onSettled)),
          inAccountQueue(
            instanceId,
            queryClient,
            botStateQueryKeys(instanceId),
          ),
          reportDemoWrite,
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/** Saves generated accounts from the setup guide. */
export const generateSetupAccountsAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("generateSetupAccounts")(function* ({
        queryClient,
        newAccounts,
        mode,
        onSaved,
      }: GeneratedAccounts & { readonly onSaved: () => void }) {
        yield* writeGeneratedAccounts(
          queryClient,
          instanceId,
          newAccounts,
          mode,
        ).pipe(
          Effect.andThen(Effect.sync(onSaved)),
          inAccountQueue(instanceId, queryClient, [
            queryKeys.instanceInfo(instanceId),
          ]),
          reportDemoWrite,
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/** Removes the selected accounts from the accounts table. */
export const removeAccountsAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("removeAccounts")(function* ({
        queryClient,
        profileIds,
      }: {
        readonly queryClient: QueryClient;
        readonly profileIds: string[];
      }) {
        // The loading toast shows while the removal waits in the queue.
        yield* Effect.gen(function* () {
          const transport = yield* currentTransport;
          yield* removeInstanceAccountsBatch(
            profileIds,
            { id: instanceId },
            transport,
            queryClient,
            queryKeys.instanceInfo(instanceId),
          );
        }).pipe(
          inAccountQueue(instanceId, queryClient, [
            queryKeys.instanceInfo(instanceId),
          ]),
          withMutationToast({
            loading: () => i18n.t("instance:account.removeToast.loading"),
            success: () =>
              i18n.t("instance:account.removeToast.success", {
                count: profileIds.length,
              }),
            error: () => i18n.t("instance:account.removeToast.error"),
          }),
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/** Saves an account that signed in with a device code. */
export const saveDeviceCodeAccountAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("saveDeviceCodeAccount")(function* ({
        queryClient,
        account,
        accountType,
      }: {
        readonly queryClient: QueryClient;
        readonly account: ProfileAccount;
        /** The import format for analytics, if known. */
        readonly accountType: string | undefined;
      }) {
        yield* addAccounts(queryClient, instanceId, [account]);
        if (accountType !== undefined)
          yield* Effect.sync(() => {
            captureEvent("accounts_imported", {
              source: "manual",
              partner_id: null,
              account_type: accountType,
              account_count: 1,
              failed_count: 0,
            });
          });
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

export interface CredentialImport {
  readonly queryClient: QueryClient;
  readonly result: CredentialLoginResult;
  /** The loading toast of the import, replaced by the final message. */
  readonly toastId: string | number;
  readonly providerId: string | null;
  /** The import format for analytics, such as `offline`. */
  readonly accountType: string;
  /** Explains the expected format when some credentials failed. */
  readonly formatHint: string;
  /** Lets the user copy the credentials when not all of them were saved. */
  readonly keepCredentials: ExternalToast;
  /** Points to the bot controls after a complete import. */
  readonly startBotsToast: ExternalToast;
}

/**
 * Saves the accounts of a finished credential import and reports the
 * outcome in its toast.
 */
export const settleCredentialImportAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("settleCredentialImport")(function* ({
        queryClient,
        result: { outcome, accounts, failed, error },
        toastId,
        providerId,
        accountType,
        formatHint,
        keepCredentials,
        startBotsToast,
      }: CredentialImport) {
        const base = { id: toastId, cancel: undefined };
        // Accounts that signed in are already authenticated. Save them for
        // every outcome, since purchased credentials may not work again.
        if (accounts.length > 0) {
          const saved = yield* addAccounts(
            queryClient,
            instanceId,
            accounts,
          ).pipe(Effect.result);
          if (Result.isFailure(saved)) {
            yield* Console.error(saved.failure);
            yield* Effect.sync(() => {
              toast.error(i18n.t("instance:account.listImportToast.error"), {
                ...base,
                ...keepCredentials,
                description: i18n.t(
                  `instance:account.listImportToast.errorReason.${getConnectionErrorKind(saved.failure)}`,
                ),
              });
            });
            return;
          }
          // Only counts and the format leave the client, never credentials.
          yield* Effect.sync(() => {
            captureEvent("accounts_imported", {
              source: providerId === null ? "manual" : "provider",
              partner_id: providerId,
              account_type: accountType,
              account_count: accounts.length,
              failed_count: failed,
            });
          });
        }

        const finished =
          outcome === "complete" && failed === 0
            ? { ...base, ...startBotsToast }
            : { ...base, ...keepCredentials };
        if (outcome === "error") yield* Console.error(error);
        yield* Effect.sync(() => {
          if (outcome === "cancelled") {
            if (accounts.length > 0) {
              toast.success(
                i18n.t("instance:account.listImportToast.cancelledSaved", {
                  count: accounts.length,
                }),
                finished,
              );
            } else {
              toast.info(
                i18n.t("instance:account.listImportToast.cancelled"),
                finished,
              );
            }
          } else if (outcome === "error") {
            const description = i18n.t(
              `instance:account.listImportToast.errorReason.${getConnectionErrorKind(error)}`,
            );
            if (accounts.length > 0) {
              toast.warning(
                i18n.t("instance:account.listImportToast.errorSaved", {
                  count: accounts.length,
                }),
                { ...finished, description },
              );
            } else {
              toast.error(i18n.t("instance:account.listImportToast.error"), {
                ...finished,
                description,
              });
            }
          } else if (accounts.length === 0) {
            toast.error(i18n.t("instance:account.listImportToast.allFailed"), {
              ...finished,
              description: formatHint,
            });
          } else if (failed > 0) {
            toast.warning(
              i18n.t("instance:account.listImportToast.someFailed", {
                count: accounts.length,
                failed,
              }),
              { ...finished, description: formatHint },
            );
          } else {
            toast.success(
              i18n.t("instance:account.listImportToast.noneFailed", {
                count: accounts.length,
              }),
              finished,
            );
          }
        });
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);
