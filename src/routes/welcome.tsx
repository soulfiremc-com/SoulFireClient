import type { AnyRedirect } from "@tanstack/react-router";
import { forkApp } from "@/lib/runtime";
import { useAtomAction } from "@/hooks/use-atom-action";
import { useAtomSet } from "@effect/atom-react";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { Effect, Cause, Exit, Option, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { pollingInterval } from "@/lib/polling-interval";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProcessDetails } from "@/components/launcher/startup-status.tsx";
import { CircuitBackground } from "@/components/launcher/circuit-background.tsx";
import {
  integratedStartup,
  trackedStartup,
  localServerStartTracker,
} from "@/components/launcher/integrated-startup.ts";
import { AUTO_START_KEY } from "@/components/launcher/integrated-settings.ts";
import { startIntegratedStartupAtom } from "@/components/launcher/integrated-atoms.ts";
import { LauncherFooter } from "@/components/launcher/launcher-footer.tsx";
import {
  stopWelcomeStartupAtom,
  welcomeSetupAtom,
} from "@/components/welcome/welcome-atoms.ts";
import {
  type WelcomeFinishState,
  WelcomeFlow,
  type WelcomeServerState,
} from "@/components/welcome/welcome-flow.tsx";
import { useDelayedCall } from "@/hooks/use-delayed-call.ts";
import {
  readCachedIntegratedDiagnostics,
  useIntegratedDiagnostics,
} from "@/hooks/use-integrated-diagnostics.ts";
import { getFailureFix } from "@/components/instance-overview/fleet-status-meta.ts";
import type { BotListEntry } from "@/generated/soulfire/bot_pb";
import { getBotDisplayState, groupBotFailures } from "@/lib/bot-fleet.ts";
import { botStatusQueryOptions } from "@/lib/bot-status-query.ts";
import { nowMillis } from "@/lib/clock.ts";
import { isDesktopApp } from "@/lib/desktop.ts";
import i18n from "@/lib/i18n";
import {
  type LauncherFailure,
  getLauncherStartupStage,
} from "@/lib/launcher-startup.ts";
import type { LocalServerStartTrigger } from "@/lib/local-server-analytics.ts";
import { captureEvent, reportBotStart } from "@/lib/posthog.ts";
import { SOULFIRE_LOGO_ICON, staticRouteChrome } from "@/lib/route-title.ts";
import { isDemo } from "@/lib/utils.tsx";
import {
  markWelcomeCompleted,
  type WelcomePlan,
  type WelcomeStep,
  welcomeDestination,
} from "@/lib/welcome.ts";
import {
  EMPTY_WELCOME_PROGRESS,
  WelcomeSetupError,
  type WelcomeSetupProgress,
} from "@/lib/welcome-setup.ts";
import { isAuthenticated, setAuthentication } from "@/lib/web-rpc.ts";

const isWelcomeSetupError = Schema.is(WelcomeSetupError);

/** After this long without a join or a failure, the project opens anyway. */
const FIRST_BOT_TIMEOUT = "1 minute";

/** The first bot that joined, or the most important failure so far. */
function summarizeFirstBot(bots: readonly BotListEntry[]) {
  const connected = bots.find((bot) => getBotDisplayState(bot) === "connected");
  const [failure] = groupBotFailures(bots);
  return {
    connectedBotId: connected?.profileId ?? null,
    failure: failure ? { kind: failure.kind, message: failure.message } : null,
  };
}

export const Route = createFileRoute("/welcome")({
  beforeLoad: (): ReturnType<typeof staticRouteChrome> | AnyRedirect => {
    // The welcome page runs a local server, which needs the desktop app.
    if (!isDesktopApp() || isDemo() || isAuthenticated()) {
      return redirect({ to: "/" });
    }
    return staticRouteChrome(
      () => i18n.t("login:welcome.documentTitle"),
      SOULFIRE_LOGO_ICON,
    );
  },
  component: WelcomePage,
});

function WelcomePage() {
  const { t } = useTranslation("login");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: diagnostics } = useIntegratedDiagnostics();
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<LauncherFailure | null>(null);
  const [finish, setFinish] = useState<WelcomeFinishState>({ status: "idle" });
  const queuedPlan = useRef<WelcomePlan | null>(null);
  const progress = useRef<WelcomeSetupProgress>(EMPTY_WELCOME_PROGRESS);
  const startedAt = useRef<number | null>(null);
  const [connectingInstance, setConnectingInstance] = useState<string | null>(
    null,
  );
  const connectingSince = useRef<number | null>(null);
  const reportedConnect = useRef(false);
  const { data: botList } = useQuery({
    ...botStatusQueryOptions(connectingInstance ?? ""),
    enabled: connectingInstance !== null,
    refetchInterval: pollingInterval(1500),
  });
  const firstBot = summarizeFirstBot(botList?.bots ?? []);

  const startStartup = useAtomSet(startIntegratedStartupAtom);
  const launch = useCallback(
    (trigger: LocalServerStartTrigger) => {
      setFailure(null);
      startStartup({
        startup: integratedStartup,
        callbacks: trackedStartup(
          localServerStartTracker,
          trigger,
          queryClient,
          {
            onReady: (credentials) => {
              // Signs in without leaving the page. Setup uses this session.
              setAuthentication(
                "integrated",
                credentials.address.trim(),
                credentials.token.trim(),
              );
              setReady(true);
              return Promise.resolve();
            },
            onError: setFailure,
          },
        ),
      });
    },
    [queryClient, startStartup],
  );

  // Starts the local server as soon as the page opens, so the download runs
  // while the user answers the questions.
  const launched = useRef(false);
  useEffect(() => {
    if (launched.current) return;
    launched.current = true;
    startedAt.current = nowMillis();
    captureEvent("welcome_viewed");
    launch("welcome");
  }, [launch]);

  useEffect(() => {
    if (ready) return undefined;
    const onPageHide = () => {
      localServerStartTracker.abandon(
        readCachedIntegratedDiagnostics(queryClient),
      );
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [queryClient, ready]);

  const openProject = useCallback(
    (plan: WelcomePlan | null, instanceId: string) => {
      const destination = plan ? welcomeDestination(plan) : "overview";
      // A full load gives the dashboard a fresh session with these credentials.
      if (destination === "accounts") {
        void navigate({
          to: "/instance/$instance/accounts",
          params: { instance: instanceId },
          search: { guide: "setup" },
          reloadDocument: true,
        });
      } else if (destination === "sdk") {
        void navigate({
          to: "/instance/$instance/sdk",
          params: { instance: instanceId },
          reloadDocument: true,
        });
      } else {
        void navigate({
          to: "/instance/$instance",
          params: { instance: instanceId },
          reloadDocument: true,
        });
      }
    },
    [navigate],
  );

  const applyPlan = useAtomAction(welcomeSetupAtom);
  const runSetup = useCallback(
    (plan: WelcomePlan) => {
      forkApp(
        applyPlan({
          plan,
          projectName: t("common:firstProject.name"),
          progress: progress.current,
          onStage: (stage) => {
            setFinish({ status: "running", stage });
          },
        }).pipe(
          Effect.flatMap((exit) =>
            Effect.sync(() => {
              if (Exit.isFailure(exit)) {
                const error = Cause.findErrorOption(exit.cause);
                if (Option.isSome(error) && isWelcomeSetupError(error.value)) {
                  const { stage } = error.value;
                  progress.current = error.value.progress;
                  setFinish({
                    status: "failed",
                    stage,
                    canOpenProject: error.value.progress.instanceId !== null,
                  });
                  captureEvent("welcome_setup_failed", {
                    goal: plan.goal,
                    stage,
                  });
                } else {
                  setFinish({
                    status: "failed",
                    stage: "project",
                    canOpenProject: false,
                  });
                }
                return;
              }
              const result = exit.value;
              if (result === undefined) return;
              markWelcomeCompleted(localStorage, "finished");
              // The next launch starts the same local server without asking.
              localStorage.setItem(AUTO_START_KEY, "true");
              captureEvent("instance_created", { source: "welcome" });
              reportBotStart(result.instanceId, result.startedBots, "welcome");
              const finishedAt = nowMillis();
              captureEvent("welcome_completed", {
                goal: plan.goal,
                accounts: plan.accounts,
                bot_count: plan.botCount,
                duration_ms: finishedAt - (startedAt.current ?? finishedAt),
              });
              if (result.startedBots > 0) {
                // Stay here until the first bot joins or fails, then show it.
                connectingSince.current = finishedAt;
                setConnectingInstance(result.instanceId);
                setFinish({ status: "connecting" });
                return;
              }
              openProject(plan, result.instanceId);
            }),
          ),
        ),
      );
    },
    [applyPlan, openProject, t],
  );

  // Runs the setup that waited for the server.
  useEffect(() => {
    const plan = queuedPlan.current;
    if (!ready || plan === null) return;
    queuedPlan.current = null;
    runSetup(plan);
  }, [ready, runSetup]);

  // Opens the first bot's live view as soon as it joins. A failure stays on
  // this page with its explanation, and a slow join opens the project.
  const openSlowProject = useDelayedCall();
  useEffect(() => {
    if (connectingInstance === null) return undefined;
    const waited = () => {
      const now = nowMillis();
      return now - (connectingSince.current ?? now);
    };
    if (firstBot.connectedBotId !== null) {
      if (!reportedConnect.current) {
        reportedConnect.current = true;
        captureEvent("welcome_first_bot_connected", { wait_ms: waited() });
      }
      void navigate({
        to: "/instance/$instance/bot/$botId",
        params: {
          instance: connectingInstance,
          botId: firstBot.connectedBotId,
        },
        reloadDocument: true,
      });
      return undefined;
    }
    if (firstBot.failure !== null) {
      if (!reportedConnect.current) {
        reportedConnect.current = true;
        captureEvent("welcome_first_bot_failed", {
          kind: firstBot.failure.kind,
          wait_ms: waited(),
        });
      }
      return undefined;
    }
    openSlowProject({
      delay: FIRST_BOT_TIMEOUT,
      run: () => {
        captureEvent("welcome_first_bot_slow", { wait_ms: waited() });
        openProject(null, connectingInstance);
      },
    });
    return () => {
      openSlowProject(Atom.Interrupt);
    };
  }, [
    connectingInstance,
    firstBot.connectedBotId,
    firstBot.failure,
    navigate,
    openProject,
    openSlowProject,
  ]);

  const fix =
    connectingInstance !== null && firstBot.failure !== null
      ? getFailureFix(firstBot.failure.kind, connectingInstance)
      : null;
  const shownFinish: WelcomeFinishState =
    finish.status === "connecting" && firstBot.failure !== null
      ? {
          status: "connectFailed",
          kind: firstBot.failure.kind,
          message: firstBot.failure.message,
          fixLabelKey: fix?.labelKey ?? null,
        }
      : finish;

  const server: WelcomeServerState = failure
    ? { status: "failed", failure }
    : ready
      ? { status: "ready" }
      : {
          status: "starting",
          stage: getLauncherStartupStage(diagnostics),
          operation: diagnostics?.operation,
        };

  const stopStartup = useAtomSet(stopWelcomeStartupAtom);
  const leave = (step: WelcomeStep | "server_failed") => {
    const switchServer = step === "server_failed";
    const finishLeaving = () => {
      markWelcomeCompleted(localStorage, switchServer ? "switched" : "skipped");
      if (switchServer) captureEvent("welcome_server_switched");
      else captureEvent("welcome_skipped", { step, server_ready: ready });
    };
    if (ready) {
      finishLeaving();
      void navigate({ to: "/user", reloadDocument: true });
      return;
    }
    stopStartup({
      queryClient,
      onStopped: () => {
        finishLeaving();
        void navigate({
          to: "/",
          search: {
            configure: "true",
            ...(switchServer && { connection: "existing" as const }),
          },
        });
      },
    });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <CircuitBackground />
      <div className="relative min-h-0 flex-1 overflow-y-auto px-4 pb-(--cookie-banner-offset)">
        <main className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-10 py-8 sm:py-12">
          <div className="flex items-center gap-2">
            <img
              className="size-7"
              width={28}
              height={28}
              src="/logo.png"
              alt=""
            />
            <p className="font-medium tracking-wide">{t("header.title")}</p>
          </div>
          <WelcomeFlow
            server={server}
            finish={shownFinish}
            serverOutput={<ProcessDetails />}
            onStepComplete={(step, goal) => {
              captureEvent("welcome_step_completed", { step, goal });
            }}
            onFinish={(plan) => {
              if (ready) {
                runSetup(plan);
                return;
              }
              queuedPlan.current = plan;
              setFinish({ status: "queued" });
            }}
            onRetryServer={() => {
              launch("retry");
            }}
            onUseOtherServer={() => {
              leave("server_failed");
            }}
            onSkip={(step) => {
              leave(step);
            }}
            onFixFailure={() => {
              if (fix === null) return;
              void navigate({ ...fix.link, reloadDocument: true });
            }}
            onOpenProject={() => {
              const instanceId =
                connectingInstance ?? progress.current.instanceId;
              if (instanceId === null) return;
              markWelcomeCompleted(localStorage, "finished");
              openProject(null, instanceId);
            }}
          />
          <LauncherFooter />
        </main>
      </div>
    </div>
  );
}
