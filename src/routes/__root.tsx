import { useAtomMount, useAtomSuspense } from "@effect/atom-react";
import { castClientAtom } from "@/lib/cast-client.ts";
import {
  createRootRouteWithContext,
  Outlet,
  useLocation,
} from "@tanstack/react-router";
import "../App.css";
import { TanStackDevtools } from "@tanstack/react-devtools";
import { type QueryClient, skipToken, useQuery } from "@tanstack/react-query";
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { useTheme } from "next-themes";
import { NuqsAdapter } from "nuqs/adapters/tanstack-router";
import { PostHogProvider } from "posthog-js/react";
import { memo, useEffect, useState } from "react";
import { CustomContextMenu } from "@/components/custom-context-menu.tsx";
import { AboutProvider } from "@/components/dialog/about-dialog.tsx";
import { SystemInfoContext } from "@/components/providers/system-info-context.tsx";
import { CookieConsentProvider } from "@/components/providers/cookie-consent-provider";
import { TerminalThemeContext } from "@/components/providers/terminal-theme-context";
import { ThemeProvider } from "@/components/providers/theme-provider.tsx";
import { SkipToContent } from "@/components/skip-to-content.tsx";
import { systemInfoAtom } from "@/components/system-info-atom.ts";
import { TailwindIndicator } from "@/components/tailwind-indicator.tsx";
import { Toaster } from "@/components/ui/sonner.tsx";
import { UpdateReadyPrompt } from "@/components/update-ready-prompt.tsx";
import { TooltipProvider } from "@/components/ui/tooltip";
import { titlebarClassName } from "@/components/window/titlebar-class-name.ts";
import { WindowTitlebar } from "@/components/window/window-titlebar.tsx";
import type { GetInstanceMetricsResponse } from "@/generated/soulfire/metrics_pb";
import { useCurrentRouteTitle } from "@/hooks/use-current-route-title.ts";
import { useDiscordPresence } from "@/hooks/use-discord-presence.ts";
import {
  useShouldShowWindowTitlebar,
  WINDOW_TITLEBAR_HEIGHT,
} from "@/hooks/use-window-titlebar.ts";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import posthog, { analyticsConsent, captureEvent } from "@/lib/posthog.ts";
import { useAnalyticsConsent } from "@/hooks/use-analytics-consent";
import { observeDesktopLaunch } from "@/lib/analytics-events";
import { localStorageOrUndefined } from "@/lib/browser-storage";
import { isImpersonating } from "@/lib/web-rpc";
import { buildDocumentTitle } from "@/lib/route-title.ts";
import { getTerminalTheme, isDemo } from "@/lib/utils.tsx";

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
}>()({
  component: RootLayout,
  // To make pendingComponent work on root route
  wrapInSuspense: true,
  pendingComponent: RootPending,
});

function RootPending() {
  const shouldShowWindowTitlebar = useShouldShowWindowTitlebar();
  const appShellStyle = {
    "--titlebar-height": shouldShowWindowTitlebar
      ? WINDOW_TITLEBAR_HEIGHT
      : "0px",
  };

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <WindowThemeSyncer />
      <div className="flex h-dvh w-dvw flex-col" style={appShellStyle}>
        {shouldShowWindowTitlebar && <div className={titlebarClassName} />}
      </div>
    </ThemeProvider>
  );
}

function PointerReset() {
  const location = useLocation();

  // Avoid mobile pointer events issues
  // When dropdowns were open when page is switched, sometimes the body still has pointer-events: none
  // This will reset it to auto
  useEffect(() => {
    document.body.style.pointerEvents = "auto";
  }, [location.pathname]);

  return null;
}

const DocumentTitleSyncer = memo(function DocumentTitleSyncer() {
  const pageTitle = useCurrentRouteTitle();

  useEffect(() => {
    document.title = buildDocumentTitle(pageTitle);
  }, [pageTitle]);

  return null;
});

const INSTANCE_PATH = /\/instance\/([^/]+)(?:\/(.*))?/u;

function getPresenceForPath(
  pathname: string,
  botInfo: string | undefined,
): { state: string; details?: string | undefined } {
  const instanceMatch = INSTANCE_PATH.exec(pathname);
  if (instanceMatch) {
    const subPage = instanceMatch[2] ?? "";

    if (subPage.startsWith("bot/"))
      return { state: "Controlling a bot", details: botInfo };
    if (subPage === "bots") return { state: "Managing bots", details: botInfo };
    if (subPage.startsWith("script/"))
      return { state: "Editing a script", details: botInfo };
    if (subPage === "scripts")
      return { state: "Managing scripts", details: botInfo };
    if (subPage === "accounts")
      return { state: "Managing accounts", details: botInfo };
    if (subPage === "proxies")
      return { state: "Managing proxies", details: botInfo };
    if (subPage === "discover")
      return { state: "Discovering servers", details: botInfo };
    if (subPage === "terminal")
      return { state: "Viewing terminal", details: botInfo };
    if (subPage === "audit-log")
      return { state: "Viewing audit log", details: botInfo };
    if (subPage === "meta")
      return { state: "Editing metadata", details: botInfo };
    if (subPage.startsWith("settings"))
      return { state: "Configuring settings", details: botInfo };

    return { state: "Viewing project overview", details: botInfo };
  }

  if (pathname.includes("/user/admin"))
    return { state: "Server administration" };
  if (pathname.includes("/user/settings")) return { state: "User settings" };
  if (pathname.includes("/user/access")) return { state: "Managing access" };
  if (pathname.includes("/user")) return { state: "User profile" };

  if (pathname === "/") return { state: "Logging in" };

  return { state: "Browsing dashboard" };
}

function DiscordPresenceUpdater() {
  const { pathname } = useLocation();
  const instanceId = INSTANCE_PATH.exec(pathname)?.[1];
  // Read the metrics that the instance pages poll, without fetching them here,
  // so the bot count follows each poll.
  const { data: botInfo } = useQuery({
    queryKey: ["instance-metrics", instanceId],
    queryFn: skipToken,
    select: (metrics: GetInstanceMetricsResponse) => {
      const lastSnapshot = metrics.snapshots.at(-1);
      return lastSnapshot
        ? `${lastSnapshot.botsOnline}/${lastSnapshot.botsTotal} bots online`
        : undefined;
    },
  });
  const presence = getPresenceForPath(pathname, botInfo);

  useDiscordPresence(presence.state, presence.details);

  return null;
}

function WindowThemeSyncer() {
  const { theme } = useTheme();

  useEffect(() => {
    if (isDesktopApp()) {
      if (theme === "dark") {
        void desktop.app.setTheme("dark");
      } else if (theme === "light") {
        void desktop.app.setTheme("light");
      } else if (theme === "system") {
        void desktop.app.setTheme(null);
      }
    }
  }, [theme]);

  return null;
}

function RootLayout() {
  useAtomMount(castClientAtom);
  // Suspends with RootPending until the desktop details load.
  const systemInfo = useAtomSuspense(systemInfoAtom).value;
  const consent = useAnalyticsConsent();
  useEffect(() => {
    if (!systemInfo || consent === "pending") return;
    observeDesktopLaunch({
      system: systemInfo,
      consent: analyticsConsent.getStatus(),
      version: APP_VERSION,
      storage: localStorageOrUndefined(),
      excluded: () => isDemo() || isImpersonating(),
      capture: (properties) =>
        captureEvent("desktop_first_launch_observed", properties),
    });
  }, [systemInfo, consent]);
  const shouldShowWindowTitlebar = useShouldShowWindowTitlebar();
  const [terminalTheme, setTerminalTheme] = useState(getTerminalTheme());
  const appShellStyle = {
    "--titlebar-height": shouldShowWindowTitlebar
      ? WINDOW_TITLEBAR_HEIGHT
      : "0px",
  };

  return (
    <PostHogProvider client={posthog}>
      <NuqsAdapter>
        <DocumentTitleSyncer />
        <DiscordPresenceUpdater />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <WindowThemeSyncer />
          <TooltipProvider delay={500}>
            <SystemInfoContext value={systemInfo}>
              <TerminalThemeContext
                value={{
                  value: terminalTheme,
                  setter: setTerminalTheme,
                }}
              >
                <div
                  className="flex h-dvh w-dvw flex-col"
                  style={appShellStyle}
                >
                  <SkipToContent />
                  <PointerReset />
                  <CustomContextMenu />
                  <CookieConsentProvider>
                    <AboutProvider>
                      {shouldShowWindowTitlebar && <WindowTitlebar />}
                      <div className="flex min-h-0 flex-1 flex-col">
                        <Outlet />
                      </div>
                      <TanStackDevtools
                        plugins={[
                          {
                            name: "TanStack Query",
                            render: <ReactQueryDevtoolsPanel />,
                          },
                          {
                            name: "TanStack Router",
                            render: <TanStackRouterDevtoolsPanel />,
                          },
                        ]}
                      />
                    </AboutProvider>
                  </CookieConsentProvider>
                </div>
              </TerminalThemeContext>
            </SystemInfoContext>
            <Toaster richColors />
            <UpdateReadyPrompt />
          </TooltipProvider>
        </ThemeProvider>
        <TailwindIndicator />
      </NuqsAdapter>
    </PostHogProvider>
  );
}
