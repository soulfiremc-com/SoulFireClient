import { Console, type Deferred, Effect } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { type ExternalToast, toast } from "sonner";
import type {
  AccountTypeCredentials,
  AccountTypeDeviceCode,
} from "@/generated/soulfire/common_pb";
import { MCAuthService } from "@/generated/soulfire/mc-auth_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import { getConnectionErrorKind } from "@/lib/connection-errors.ts";
import {
  type CredentialLoginProgress,
  type CredentialLoginResult,
  collectCredentialLogins,
} from "@/lib/credential-login-stream.ts";
import {
  type DeviceCodeData,
  watchDeviceCodeLogin,
} from "@/lib/device-code-login.ts";
import { externalCall } from "@/lib/external-call.ts";
import i18n from "@/lib/i18n";
import { DemoReadOnlyError } from "@/lib/instance-mutations.ts";
import { createRpcClient } from "@/lib/rpc";
import type { ProfileAccount } from "@/lib/types.ts";

const authClient = Effect.gen(function* () {
  const transport = yield* (yield* ServerTransport).current;
  if (transport === null) return yield* DemoReadOnlyError.make({});
  return createRpcClient(MCAuthService, transport);
});

export interface CredentialLogin {
  readonly instanceId: string;
  readonly service: AccountTypeCredentials;
  readonly payload: string[];
  readonly progressMessage: (progress: CredentialLoginProgress) => string;
  /**
   * Runs once for every outcome, with the accounts that signed in so far.
   * The loading toast is still open under toastId unless the user canceled
   * it, so replace it with the final message.
   */
  readonly onSettled: (
    result: CredentialLoginResult,
    toastId: string | number,
  ) => void | Promise<void>;
  /** The loading toast, with its cancel button. */
  readonly toastId: string | number;
  readonly loadingData: ExternalToast;
  /** Completing it stops the sign-in. */
  readonly cancelled: Deferred.Deferred<undefined>;
}

/**
 * Signs in credentials through the server and shows the progress in the
 * loading toast. The atoms stay alive, so a sign-in finishes after the page
 * closes. A failing `onSettled` is logged.
 */
export const credentialLoginAtom = appRuntime
  .fn(
    Effect.fn("credentialLogin")(function* (login: CredentialLogin) {
      const { toastId, loadingData } = login;
      const total = login.payload.length;
      const client = yield* authClient;
      const result = yield* collectCredentialLogins(
        client.loginCredentials({
          instanceId: login.instanceId,
          service: login.service,
          payload: login.payload,
        }),
        total,
        (progress) => {
          toast.loading(login.progressMessage(progress), {
            id: toastId,
            ...loadingData,
          });
        },
        login.cancelled,
      );
      if (result.outcome !== "cancelled") {
        // Saving can take a moment and cannot be canceled.
        yield* Effect.sync(() => {
          toast.loading(
            login.progressMessage({
              checked: result.accounts.length + result.failed,
              total,
              success: result.accounts.length,
              failed: result.failed,
            }),
            { id: toastId, cancel: undefined },
          );
        });
      }
      yield* externalCall(() =>
        Promise.resolve(login.onSettled(result, toastId)),
      ).pipe(Effect.catch(Console.error));
    }),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

export interface DeviceCodeSave {
  readonly account: ProfileAccount;
  readonly toastId: string | number;
  readonly saveAccount: (account: ProfileAccount) => Promise<void>;
  readonly successToast: ExternalToast;
}

/**
 * Saves an account that signed in with a device code. A failed save offers
 * the save again in the toast instead of a new sign-in.
 */
export const saveDeviceCodeAccountAtom: Atom.AtomResultFn<
  DeviceCodeSave,
  void
> = Atom.fn(
  Effect.fn("saveDeviceCodeAccount")(function* (save: DeviceCodeSave) {
    const { toastId } = save;
    const registry = yield* AtomRegistry.AtomRegistry;
    yield* Effect.sync(() => {
      toast.loading(i18n.t("instance:account.deviceCodeImportToast.saving"), {
        id: toastId,
        cancel: undefined,
      });
    });
    yield* externalCall(() => save.saveAccount(save.account)).pipe(
      Effect.andThen(
        Effect.sync(() => {
          toast.success(
            i18n.t("instance:account.deviceCodeImportToast.success"),
            { ...save.successToast, id: toastId, cancel: undefined },
          );
        }),
      ),
      // The account already signed in, so offer the save again instead of
      // making the user sign in from the start.
      Effect.catch((error) =>
        Console.error(error.cause).pipe(
          Effect.andThen(
            Effect.sync(() => {
              toast.error(
                i18n.t("instance:account.deviceCodeImportToast.saveError"),
                {
                  id: toastId,
                  cancel: undefined,
                  description: i18n.t(
                    `instance:account.listImportToast.errorReason.${getConnectionErrorKind(error.cause)}`,
                  ),
                  duration: Infinity,
                  closeButton: true,
                  action: {
                    label: i18n.t(
                      "instance:account.deviceCodeImportToast.retrySave",
                    ),
                    onClick: () => {
                      registry.set(saveDeviceCodeAccountAtom, save);
                    },
                  },
                },
              );
            }),
          ),
        ),
      ),
    );
  }),
  { concurrent: true },
).pipe(Atom.keepAlive);

export interface DeviceCodeLogin {
  readonly instanceId: string;
  readonly type: AccountTypeDeviceCode;
  readonly onCode: (code: DeviceCodeData) => void;
  /** Runs when the sign-in ends, before the account saves. */
  readonly onEnded: () => void;
  readonly toastId: string | number;
  readonly cancelled: Deferred.Deferred<undefined>;
  readonly saveAccount: (account: ProfileAccount) => Promise<void>;
  readonly successToast: ExternalToast;
}

/** Runs a device code sign-in in the loading toast, then saves the account. */
export const deviceCodeLoginAtom = appRuntime
  .fn(
    Effect.fn("deviceCodeLogin")(function* (login: DeviceCodeLogin) {
      const { toastId } = login;
      const registry = yield* AtomRegistry.AtomRegistry;
      const client = yield* authClient;
      const result = yield* watchDeviceCodeLogin(
        client.loginDeviceCode({
          instanceId: login.instanceId,
          service: login.type,
        }),
        login.onCode,
        login.cancelled,
      );
      yield* Effect.sync(login.onEnded);
      switch (result.outcome) {
        case "cancelled": {
          yield* Effect.sync(() => {
            toast.dismiss(toastId);
          });
          return;
        }
        case "error": {
          yield* Console.error(result.error);
          yield* Effect.sync(() => {
            toast.error(
              i18n.t("instance:account.deviceCodeImportToast.error"),
              {
                id: toastId,
                cancel: undefined,
                description: i18n.t(
                  `instance:account.listImportToast.errorReason.${getConnectionErrorKind(result.error)}`,
                ),
              },
            );
          });
          return;
        }
        case "account": {
          yield* Effect.sync(() => {
            registry.set(saveDeviceCodeAccountAtom, {
              account: result.account,
              toastId,
              saveAccount: login.saveAccount,
              successToast: login.successToast,
            });
          });
          break;
        }
      }
    }),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);
