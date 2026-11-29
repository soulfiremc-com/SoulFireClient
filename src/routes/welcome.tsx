import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { usePostHog } from "posthog-js/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IntegratedServerProcessOutput } from "@/components/IntegratedServerDiagnostics.tsx";
import { CircuitBackground } from "@/components/launcher/circuit-background.tsx";
import {
  integratedStartup,
  localServerStartTracker,
} from "@/components/launcher/integrated-startup.ts";
import {
  AUTO_START_KEY,
  getLocalServerStartContext,
} from "@/components/launcher/integrated-settings.ts";
import { LauncherFooter } from "@/components/launcher/launcher-footer.tsx";
import {
  type WelcomeFinishState,
  WelcomeFlow,
  type WelcomeServerState,
} from "@/components/welcome/welcome-flow.tsx";
import {
  fetchIntegratedDiagnostics,
  readCachedIntegratedDiagnostics,
  useIntegratedDiagnostics,
} from "@/hooks/use-integrated-diagnostics.ts";
import { isDesktopApp } from "@/lib/desktop.ts";
import i18n from "@/lib/i18n";
import {
  diagnoseLauncherFailure,
  getLauncherStartupStage,
} from "@/lib/launcher-startup.ts";
import type { LocalServerStartTrigger } from "@/lib/local-server-analytics.ts";
import { isPostHogConfigured } from "@/lib/posthog.ts";
import { SOULFIRE_LOGO_ICON, staticRouteChrome } from "@/lib/route-title.ts";
import { isDemo } from "@/lib/utils.tsx";
import {
  markWelcomeCompleted,
  type WelcomePlan,
  welcomeDestination,
} from "@/lib/welcome.ts";
import {
  applyWelcomePlan,
  EMPTY_WELCOME_PROGRESS,
  WelcomeSetupError,
  type WelcomeSetupProgress,
} from "@/lib/welcome-setup.ts";
import {
  createTransport,
  isAuthenticated,
  setAuthentication,
} from "@/lib/web-rpc.ts";

export const Route = createFileRoute("/welcome")({
  beforeLoad: () => {
    // The welcome page runs a local server, which needs the desktop app.
    if (!isDesktopApp() || isDemo() || isAuthenticated()) {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router handles a thrown redirect
      throw redirect({ to: "/" });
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
  const posthog = usePostHog();
  const { data: diagnostics } = useIntegratedDiagnostics();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [finish, setFinish] = useState<WelcomeFinishState>({ status: "idle" });
  const queuedPlan = useRef<WelcomePlan | null>(null);
  const progress = useRef<WelcomeSetupProgress>(EMPTY_WELCOME_PROGRESS);
  const startedAt = useRef<number | null>(null);

  const capture = useCallback(
    (event: string, properties: Record<string, unknown> = {}) => {
      if (isPostHogConfigured) posthog.capture(event, properties);
    },
    [posthog],
  );

  const launch = useCallback(
    (trigger: LocalServerStartTrigger) => {
      if (!localServerStartTracker.running) {
        localServerStartTracker.begin(
          trigger,
          getLocalServerStartContext(localStorage),
        );
      }
      setFailed(false);
      integratedStartup.start({
        onReady: async (credentials) => {
          localServerStartTracker.succeed(
            readCachedIntegratedDiagnostics(queryClient),
          );
          // Signs in without leaving the page. Setup uses this session.
          setAuthentication(
            "integrated",
            credentials.address.trim(),
            credentials.token.trim(),
          );
          setReady(true);
          await Promise.resolve();
        },
        onError: () => {
          setFailed(true);
          void localServerStartTracker.fail(
            fetchIntegratedDiagnostics(queryClient),
          );
        },
      });
    },
    [queryClient],
  );

  // Starts the local server as soon as the page opens, so the download runs
  // while the user answers the questions.
  const launched = useRef(false);
  useEffect(() => {
    if (launched.current) return;
    launched.current = true;
    startedAt.current = Date.now();
    capture("welcome_viewed");
    launch("welcome");
  }, [capture, launch]);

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
    async (plan: WelcomePlan | null, instanceId: string) => {
      const destination = plan ? welcomeDestination(plan) : "overview";
      // A full load gives the dashboard a fresh session with these credentials.
      if (destination === "accounts") {
        await navigate({
          to: "/instance/$instance/accounts",
          params: { instance: instanceId },
          search: { guide: "setup" },
          reloadDocument: true,
        });
      } else if (destination === "sdk") {
        await navigate({
          to: "/instance/$instance/sdk",
          params: { instance: instanceId },
          reloadDocument: true,
        });
      } else {
        await navigate({
          to: "/instance/$instance",
          params: { instance: instanceId },
          reloadDocument: true,
        });
      }
    },
    [navigate],
  );

  const runSetup = useCallback(
    async (plan: WelcomePlan) => {
      const transport = createTransport();
      if (transport === null) return;
      try {
        const result = await applyWelcomePlan({
          transport,
          plan,
          projectName: t("common:firstProject.name"),
          progress: progress.current,
          onStage: (stage) => {
            setFinish({ status: "running", stage });
          },
        });
        markWelcomeCompleted(localStorage, "finished");
        // The next launch starts the same local server without asking.
        localStorage.setItem(AUTO_START_KEY, "true");
        capture("instance_created", { source: "welcome" });
        if (result.startedBots > 0) {
          capture("bot_start_completed", {
            bot_count: result.startedBots,
            source: "welcome",
          });
        }
        capture("welcome_completed", {
          goal: plan.goal,
          accounts: plan.accounts,
          bot_count: plan.botCount,
          duration_ms: Date.now() - (startedAt.current ?? Date.now()),
        });
        await openProject(plan, result.instanceId);
      } catch (error) {
        console.error(error);
        if (error instanceof WelcomeSetupError) {
          progress.current = error.progress;
          setFinish({
            status: "failed",
            stage: error.stage,
            canOpenProject: error.progress.instanceId !== null,
          });
          capture("welcome_setup_failed", {
            goal: plan.goal,
            stage: error.stage,
          });
        } else {
          setFinish({
            status: "failed",
            stage: "project",
            canOpenProject: false,
          });
        }
      }
    },
    [capture, openProject, t],
  );

  // Runs the setup that waited for the server.
  useEffect(() => {
    const plan = queuedPlan.current;
    if (!ready || plan === null) return;
    queuedPlan.current = null;
    void runSetup(plan);
  }, [ready, runSetup]);

  const server: WelcomeServerState = failed
    ? { status: "failed", failure: diagnoseLauncherFailure(diagnostics) }
    : ready
      ? { status: "ready" }
      : { status: "starting", stage: getLauncherStartupStage(diagnostics) };

  const leave = async (step: string) => {
    markWelcomeCompleted(localStorage, "skipped");
    capture("welcome_skipped", { step, server_ready: ready });
    if (ready) {
      await navigate({ to: "/user", reloadDocument: true });
      return;
    }
    try {
      await integratedStartup.cancel();
      localServerStartTracker.cancel(
        readCachedIntegratedDiagnostics(queryClient),
      );
    } catch (error) {
      console.error(error);
    }
    await navigate({ to: "/", search: { configure: "true" } });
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
            finish={finish}
            serverOutput={<IntegratedServerProcessOutput />}
            onStepComplete={(step, goal) => {
              capture("welcome_step_completed", { step, goal });
            }}
            onFinish={(plan) => {
              if (ready) {
                void runSetup(plan);
                return;
              }
              queuedPlan.current = plan;
              setFinish({ status: "queued" });
            }}
            onRetryServer={() => {
              launch("retry");
            }}
            onUseOtherServer={() => {
              void leave("server_failed");
            }}
            onSkip={(step) => {
              void leave(step);
            }}
            onOpenProject={() => {
              const instanceId = progress.current.instanceId;
              if (instanceId === null) return;
              markWelcomeCompleted(localStorage, "finished");
              void openProject(null, instanceId);
            }}
          />
          <LauncherFooter />
        </main>
      </div>
    </div>
  );
}
