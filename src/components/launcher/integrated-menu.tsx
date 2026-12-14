import {
  ArrowLeftIcon,
  BoxIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  PlayIcon,
  RotateCcwIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IntegratedServerProcessOutput } from "@/components/IntegratedServerDiagnostics";
import {
  cancelIntegratedStartupAtom,
  startIntegratedStartupAtom,
  resetIntegratedDataAtom,
} from "@/components/launcher/integrated-atoms.ts";
import { IntegratedConfigureMenu } from "@/components/launcher/integrated-configure-menu.tsx";
import type { LoginType } from "@/components/launcher/launcher-types.ts";
import {
  StartupFailureNotice,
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { getLocalServerStartContext } from "@/components/launcher/integrated-settings.ts";
import {
  fetchIntegratedDiagnostics,
  readCachedIntegratedDiagnostics,
  useIntegratedDiagnostics,
} from "@/hooks/use-integrated-diagnostics.ts";
import type { DesktopIntegratedServerCredentials } from "@/lib/desktop-api.ts";
import type { IntegratedStartup } from "@/lib/integrated-startup.ts";
import {
  diagnoseLauncherFailure,
  getLauncherStartupStage,
} from "@/lib/launcher-startup.ts";
import type {
  LocalServerStartTracker,
  LocalServerStartTrigger,
} from "@/lib/local-server-analytics.ts";

import { Number as Num } from "effect";

type IntegratedState = "configure" | "loading" | "error";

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
      // A start while one runs does nothing, so it is not a new attempt.
      if (!tracker.running) {
        tracker.begin(trigger, getLocalServerStartContext(localStorage));
      }
      startIntegrated({
        startup,
        callbacks: {
          onReady: (credentials) => {
            tracker.succeed(readCachedIntegratedDiagnostics(queryClient));
            return onReady(credentials);
          },
          onError: () => {
            setFailedAttempts(Num.increment);
            setIntegratedState("error");
            // Read the newest output, so the failure category sees the crash.
            void tracker.fail(fetchIntegratedDiagnostics(queryClient));
          },
        },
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
    case "error": {
      return (
        <IntegratedErrorMenu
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
    default: {
      return integratedState satisfies never;
    }
  }
}

function ProcessDetails({ defaultOpen }: { defaultOpen?: boolean }) {
  const { t } = useTranslation("login");
  return (
    <Collapsible defaultOpen={defaultOpen}>
      <CollapsibleTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="group/details w-fit"
          />
        }
      >
        <BoxIcon data-icon="inline-start" />
        {t("integrated.details")}
        <ChevronRightIcon
          data-icon="inline-end"
          className="group-data-panel-open/details:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-3">
        <IntegratedServerProcessOutput />
      </CollapsibleContent>
    </Collapsible>
  );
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
          <StartupProgress stage={getLauncherStartupStage(data)} />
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
  failedAttempts,
  setLoginType,
  onConfigure,
  onRetry,
}: {
  failedAttempts: number;
  setLoginType: (type: LoginType) => void;
  onConfigure: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation("login");
  const resetData = useAtomSet(resetIntegratedDataAtom);
  const resetting = useAtomValue(resetIntegratedDataAtom).waiting;
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const { data } = useIntegratedDiagnostics();
  const failure = diagnoseLauncherFailure(data);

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
        <StartupFailureNotice key={failedAttempts} failure={failure} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={resetting} onClick={onRetry}>
            <PlayIcon data-icon="inline-start" />
            {t("integrated.retry")}
          </Button>
          <Button variant="outline" disabled={resetting} onClick={onConfigure}>
            <SlidersHorizontalIcon data-icon="inline-start" />
            {t("integrated.changeSettings")}
          </Button>
          <Button
            variant="outline"
            disabled={resetting}
            onClick={() => {
              setLoginType("DEDICATED");
            }}
          >
            <ServerIcon data-icon="inline-start" />
            {t("integrated.useExisting")}
          </Button>
        </div>
        <ProcessDetails defaultOpen />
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
            {t("integrated.reset.button")}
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
