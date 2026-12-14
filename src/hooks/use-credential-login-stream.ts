import { useAtomSet } from "@effect/atom-react";
import { Deferred, Effect } from "effect";
import { use, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { type ExternalToast, toast } from "sonner";
import {
  type CredentialLogin,
  credentialLoginAtom,
} from "@/components/accounts/account-login-atoms.ts";
import { TransportContext } from "@/components/providers/transport-context.tsx";

export type CredentialLoginOptions = Omit<
  CredentialLogin,
  "toastId" | "loadingData" | "cancelled"
>;

export interface CredentialLoginHandle {
  toastId: string | number;
  cancel: () => void;
}

/**
 * Signs in credentials through the server and shows the progress in a
 * cancelable loading toast. Returns null without a server connection.
 */
export function useCredentialLoginStream() {
  const transport = use(TransportContext);
  const { t } = useTranslation("common");
  const login = useAtomSet(credentialLoginAtom);

  return useCallback(
    (options: CredentialLoginOptions): CredentialLoginHandle | null => {
      if (transport === null) return null;

      const cancelled = Deferred.makeUnsafe<undefined>();
      const cancel = () => {
        Deferred.doneUnsafe(cancelled, Effect.undefined);
      };
      const loadingData: ExternalToast = {
        cancel: { label: t("cancel"), onClick: cancel },
      };
      const toastId = toast.loading(
        options.progressMessage({
          checked: 0,
          total: options.payload.length,
          success: 0,
          failed: 0,
        }),
        loadingData,
      );
      login({ ...options, toastId, loadingData, cancelled });
      return { toastId, cancel };
    },
    [login, transport, t],
  );
}
