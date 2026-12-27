import {
  ArrowLeftIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  cancelIntegratedStartupAtom,
  startIntegratedStartupAtom,
  resetIntegratedDataAtom,
} from "@/components/launcher/integrated-atoms.ts";
import { IntegratedConfigureMenu } from "@/components/launcher/integrated-configure-menu.tsx";
import type { LoginType } from "@/components/launcher/launcher-types.ts";
import {
  ProcessDetails,
  StartupRecovery,
  StartupProgress,
} from "@/components/launcher/startup-status.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card.tsx";

import { useQueryClient } from "@tanstack/react-query";
import { trackedStartup } from "@/components/launcher/integrated-startup.ts";
import {
  readCachedIntegratedDiagnostics,
  useIntegratedDiagnostics,
} from "@/hooks/use-integrated-diagnostics.ts";
import type { DesktopIntegratedServerCredentials } from "@/lib/desktop-api.ts";
import type { IntegratedStartup } from "@/lib/integrated-startup.ts";
import {
  type LauncherFailure,
  getLauncherStartupStage,
} from "@/lib/launcher-startup.ts";
import type {
  LocalServerStartTracker,
  LocalServerStartTrigger,
} from "@/lib/local-server-analytics.ts";

import { Number as Num } from "effect";

type IntegratedState = "configure" | "loading" | LauncherFailure;

export function IntegratedMenu({
  autoStart,
  onAutoStart,
  onReady,
  setLoginType,
  startup,
  tracker,
}: {
  autoStart: boolean;
  onAutoStart: () => void;
  onReady: (credentials: DesktopIntegratedServerCredentials) => Promise<void>;
  setLoginType: (type: LoginType) => void;
  startup: IntegratedStartup;
  tracker: LocalServerStartTracker;
}) {
  const queryClient = useQueryClient();
  const hasAutoStarted = useRef(false);
  const [integratedState, setIntegratedState] = useState<IntegratedState>(
    autoStart ? "loading" : "configure",
  );
  const startIntegrated = useAtomSet(startIntegratedStartupAtom);
  const cancelStartup = useAtomSet(cancelIntegratedStartupAtom);
  const cancelling = useAtomValue(cancelIntegratedStartupAtom).waiting;
  // Counts failures in a row, so a retry that fails again still gives feedback.
  const [failedAttempts, setFailedAttempts] = useState(0);
  // Only sets state from the startup callbacks, so the auto-start effect can
  // call it.
  const launch = useCallback(
    (trigger: LocalServerStartTrigger) => {
      startIntegrated({
        startup,
        callbacks: trackedStartup(tracker, trigger, queryClient, {
          onReady,
          onError: (failure) => {
            setFailedAttempts(Num.increment);
            setIntegratedState(failure);
          },
        }),
      });
    },
    [onReady, queryClient, startup, startIntegrated, tracker],
  );
  useEffect(() => {
    if (!autoStart || hasAutoStarted.current) return;
    hasAutoStarted.current = true;
    onAutoStart();
    launch("auto");
  }, [autoStart, onAutoStart, launch]);
  useEffect(() => {
    if (integratedState !== "loading") return undefined;
    // Closing the window during a slow first start is the most common way
    // people give up, and nothing else reports it.
    const onPageHide = () => {
      tracker.abandon(readCachedIntegratedDiagnostics(queryClient));
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [integratedState, queryClient, tracker]);

  switch (integratedState) {
    case "configure": {
      return (
        <IntegratedConfigureMenu
          onBack={() => {
            setLoginType(null);
          }}
          onStart={() => {
            setFailedAttempts(0);
            setIntegratedState("loading");
            launch("manual");
          }}
        />
      );
    }
    case "loading": {
      return (
        <IntegratedLoadingMenu
          cancelStartup={() => {
            cancelStartup({
              cancel: startup.cancel,
              onCancelled: () => {
                tracker.cancel(readCachedIntegratedDiagnostics(queryClient));
                setIntegratedState("configure");
              },
            });
          }}
          cancelling={cancelling}
        />
      );
    }
    default: {
      return (
        <IntegratedErrorMenu
          failure={integratedState}
          failedAttempts={failedAttempts}
          setLoginType={setLoginType}
          onConfigure={() => {
            setIntegratedState("configure");
          }}
          onRetry={() => {
            setIntegratedState("loading");
            launch("retry");
          }}
        />
      );
    }
  }
}

function IntegratedLoadingMenu({
  cancelStartup,
  cancelling,
}: {
  cancelStartup: () => void;
  cancelling: boolean;
}) {
  const { t } = useTranslation("login");
  const { data } = useIntegratedDiagnostics();
  return (
    <Card>
      <CardHeader>
        <CardTitle size="lg">
          {t(cancelling ? "integrated.cancelling" : "integrated.toast.loading")}
        </CardTitle>
        <CardDescription>
          {t("integrated.progress.description")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div aria-live="polite">
          <StartupProgress
            stage={getLauncherStartupStage(data)}
            operation={data?.operation}
          />
        </div>
        <ProcessDetails />
      </CardContent>
      <CardFooter>
        <Button variant="outline" disabled={cancelling} onClick={cancelStartup}>
          <XIcon data-icon="inline-start" />
          {t(cancelling ? "integrated.cancelling" : "integrated.cancel")}
        </Button>
      </CardFooter>
    </Card>
  );
}

function IntegratedErrorMenu({
  failure,
  failedAttempts,
  setLoginType,
  onConfigure,
  onRetry,
}: {
  failure: LauncherFailure;
  failedAttempts: number;
  setLoginType: (type: LoginType) => void;
  onConfigure: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation("login");
  const resetData = useAtomSet(resetIntegratedDataAtom);
  const resetting = useAtomValue(resetIntegratedDataAtom).waiting;
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  return (
    <Card>
      <CardHeader>
        <CardTitle size="lg">{t("integrated.toast.error")}</CardTitle>
        {failedAttempts > 1 && (
          <CardDescription>
            {t("integrated.failedAttempts", { count: failedAttempts })}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <StartupRecovery
          key={failedAttempts}
          failure={failure}
          disabled={resetting}
          onRetry={onRetry}
          onConfigure={onConfigure}
          onUseOtherServer={() => {
            setLoginType("DEDICATED");
          }}
        />
        <ProcessDetails />
      </CardContent>
      <CardFooter className="flex flex-wrap justify-between gap-2">
        <Button
          variant="ghost"
          disabled={resetting}
          onClick={() => {
            setLoginType(null);
          }}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {t("integrated.form.back")}
        </Button>
        <AlertDialog open={confirmResetOpen} onOpenChange={setConfirmResetOpen}>
          <AlertDialogTrigger
            render={<Button variant="ghost" disabled={resetting} />}
          >
            {resetting ? (
              <LoaderCircleIcon
                className="animate-spin"
                data-icon="inline-start"
              />
            ) : (
              <RotateCcwIcon data-icon="inline-start" />
            )}
            <span>{t("integrated.reset.button")}</span>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("integrated.reset.confirmTitle")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t("integrated.reset.confirmDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {t("integrated.reset.keep")}
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  setConfirmResetOpen(false);
                  resetData();
                }}
              >
                {t("integrated.reset.button")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardFooter>
    </Card>
  );
}
