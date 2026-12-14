import { useAtomSet } from "@effect/atom-react";
import { Deferred, Effect } from "effect";
import { use, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ExternalToast, toast } from "sonner";
import { deviceCodeLoginAtom } from "@/components/accounts/account-login-atoms.ts";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import type { AccountTypeDeviceCode } from "@/generated/soulfire/common_pb";
import type { DeviceCodeData } from "@/lib/device-code-login.ts";
import type { ProfileAccount } from "@/lib/types.ts";

const cancelJob = (job: Deferred.Deferred<undefined> | null) => {
  if (job !== null) Deferred.doneUnsafe(job, Effect.undefined);
};

/**
 * Runs a device code sign-in with a cancelable loading toast. `code` holds
 * the code to show while the server waits for the user. Canceling the toast
 * or closing the code dialog stops the sign-in. Leaving the page does not,
 * so a code the user already entered still signs in.
 */
export function useDeviceCodeLogin({
  instanceId,
  saveAccount,
  successToast,
}: {
  instanceId: string;
  saveAccount: (account: ProfileAccount) => Promise<void>;
  successToast: ExternalToast;
}) {
  const { t } = useTranslation("instance");
  const transport = use(TransportContext);
  const [code, setCode] = useState<DeviceCodeData | null>(null);
  const activeJob = useRef<Deferred.Deferred<undefined> | null>(null);
  const login = useAtomSet(deviceCodeLoginAtom);

  const cancel = useCallback(() => {
    cancelJob(activeJob.current);
  }, []);

  const start = useCallback(
    (type: AccountTypeDeviceCode) => {
      if (transport === null) {
        toast.info(t("account.import.demo"));
        return;
      }

      cancelJob(activeJob.current);
      const job = Deferred.makeUnsafe<undefined>();
      activeJob.current = job;
      const toastId = toast.loading(
        t("account.deviceCodeImportToast.loading"),
        {
          cancel: {
            label: t("common:cancel"),
            onClick: () => {
              cancelJob(job);
            },
          },
        },
      );
      login({
        instanceId,
        type,
        onCode: setCode,
        onEnded: () => {
          if (activeJob.current === job) {
            activeJob.current = null;
            setCode(null);
          }
        },
        toastId,
        cancelled: job,
        saveAccount,
        successToast,
      });
    },
    [instanceId, login, saveAccount, successToast, t, transport],
  );

  return { code, start, cancel };
}
