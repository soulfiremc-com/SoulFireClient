import type { Transport } from "@connectrpc/connect";
import { Cause, Console, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ProxyCheckService } from "@/generated/soulfire/proxy-check_pb";
import { useLatestEffect } from "@/hooks/use-latest-effect.ts";
import { checkProxies } from "@/lib/proxy-check";
import { createRpcClient } from "@/lib/rpc";
import type { ProfileProxy } from "@/lib/types";

const keepFailed = () => Promise.resolve();

export function useProxyCheck(
  transport: Transport | null,
  instanceId: string,
  removeFailed: (proxies: ProfileProxy[]) => Promise<unknown>,
) {
  const { t } = useTranslation("instance");
  // One check runs at a time. A new check or unmounting interrupts it.
  const { run: start } = useLatestEffect();
  // The toast of the running check, so an old toast cannot cancel a new check.
  const activeToast = useRef<string | number | null>(null);
  useEffect(
    () => () => {
      start(Atom.Interrupt);
    },
    [transport, instanceId, start],
  );

  return useCallback(
    (proxies: ProfileProxy[], removeFailedProxies = true) => {
      if (!transport || proxies.length === 0) return;
      const loading = (progress: { success: number; failed: number }) =>
        t("proxy.checkToast.loading", {
          ...progress,
          checked: progress.success + progress.failed,
          total: proxies.length,
        });
      const cancel = {
        label: t("common:cancel"),
        onClick: () => {
          if (activeToast.current === toastId) start(Atom.Interrupt);
          else toast.dismiss(toastId);
        },
      };
      const toastId = toast.loading(loading({ success: 0, failed: 0 }), {
        cancel,
      });
      activeToast.current = toastId;
      // The stream is lazy. The request starts when the check runs.
      const responses = createRpcClient(ProxyCheckService, transport).check({
        instanceId,
        proxy: proxies,
      });
      const check = checkProxies(
        responses,
        removeFailedProxies ? removeFailed : keepFailed,
        (progress) => {
          toast.loading(loading(progress), { id: toastId, cancel });
        },
      ).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            toast.success(
              removeFailedProxies
                ? t("proxy.checkToast.success", { count: result.failed })
                : t("proxy.checkToast.successKept", {
                    failed: result.failed,
                    count: proxies.length,
                  }),
              { id: toastId, cancel: undefined },
            );
          }),
        ),
        Effect.tapCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : cause.pipe(
                Cause.squash,
                Console.error,
                Effect.andThen(
                  Effect.sync(() => {
                    toast.error(t("proxy.checkToast.error"), {
                      id: toastId,
                      cancel: undefined,
                    });
                  }),
                ),
              ),
        ),
        Effect.catch((error) =>
          Effect.logDebug(
            "Reported proxy check failure",
            error instanceof Error ? error.name : typeof error,
          ),
        ),
        Effect.asVoid,
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            toast.dismiss(toastId);
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (activeToast.current === toastId) activeToast.current = null;
          }),
        ),
      );
      start(check);
    },
    [transport, instanceId, removeFailed, start, t],
  );
}
