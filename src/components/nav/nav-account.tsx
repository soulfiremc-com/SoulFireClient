import { ProviderUnavailable } from "@/components/providers/provider-unavailable";
import { forkApp } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { Effect } from "effect";
import { useAtomSet } from "@effect/atom-react";
import { flavorEntries } from "@catppuccin/palette";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import {
  ActivityIcon,
  ChevronsUpDown,
  CircleHelpIcon,
  CookieIcon,
  FolderIcon,
  HeartHandshakeIcon,
  LanguagesIcon,
  LaptopMinimalIcon,
  LogOutIcon,
  MoonIcon,
  PaintRollerIcon,
  PowerIcon,
  SunIcon,
  SunMoonIcon,
  VenetianMaskIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Suspense, use, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAboutContext } from "@/components/dialog/about-context.ts";
import { useCookieConsentContext } from "@/components/providers/cookie-consent-context";
import { ExternalLink } from "@/components/external-link.tsx";
import { IntegratedServerDiagnosticsDialog } from "@/components/IntegratedServerDiagnostics";
import CastMenuEntry from "@/components/nav/cast-menu-entry.tsx";
import { SystemInfoContext } from "@/components/providers/system-info-context.tsx";
import { useTerminalThemeContext } from "@/components/providers/terminal-theme-context.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { UserAvatar } from "@/components/user-avatar.tsx";
import { useDisconnectSession } from "@/hooks/use-disconnect-session.ts";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import { openDesktopFolderAtom } from "@/lib/desktop-atoms.ts";
import { isPostHogConfigured } from "@/lib/posthog";
import {
  getLanguageName,
  languageEmoji,
  setTerminalTheme,
} from "@/lib/utils.tsx";
import {
  getServerType,
  isImpersonating,
  stopImpersonation,
} from "@/lib/web-rpc.ts";

function SidebarAccountButton() {
  const clientDataQueryOptions = useRouteContext({
    from: "/_dashboard",
    select: (context) => context.clientDataQueryOptions,
  });
  const { data: clientInfo } = useSuspenseQuery(clientDataQueryOptions);

  return (
    <DropdownMenuTrigger
      render={
        <SidebarMenuButton
          size="lg"
          className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
          tooltip={`${clientInfo.username} | ${clientInfo.email}`}
        />
      }
    >
      <UserAvatar
        username={clientInfo.username}
        email={clientInfo.email}
        className="size-8"
      />
      <div className="grid flex-1 text-left text-sm/tight">
        <span className="truncate font-semibold">{clientInfo.username}</span>
        <span className="truncate text-xs">{clientInfo.email}</span>
      </div>
      <ChevronsUpDown className="ml-auto size-4" />
    </DropdownMenuTrigger>
  );
}

function SidebarAccountButtonSkeleton() {
  return (
    <DropdownMenuTrigger
      render={
        <SidebarMenuButton
          size="lg"
          className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
        />
      }
    >
      <Skeleton className="relative flex size-8 shrink-0 overflow-hidden" />
      <div className="grid flex-1 gap-2 text-left text-sm/tight">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-3 w-24" />
      </div>
      <ChevronsUpDown className="ml-auto size-4" />
    </DropdownMenuTrigger>
  );
}

function DropdownAccountHeader() {
  const clientDataQueryOptions = useRouteContext({
    from: "/_dashboard",
    select: (context) => context.clientDataQueryOptions,
  });
  const { data: clientInfo } = useSuspenseQuery(clientDataQueryOptions);

  return (
    <div className="flex items-center gap-2 px-1 py-1.5">
      <UserAvatar
        username={clientInfo.username}
        email={clientInfo.email}
        className="size-8"
      />
      <div className="grid flex-1">
        <span className="truncate font-semibold">{clientInfo.username}</span>
        <span className="truncate text-xs">{clientInfo.email}</span>
      </div>
    </div>
  );
}

function DropdownAccountHeaderSkeleton() {
  return (
    <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
      <Skeleton className="size-8" />
      <div className="grid flex-1 gap-2 text-left text-sm/tight">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-3 w-24" />
      </div>
    </div>
  );
}

export function NavAccount() {
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const { t, i18n } = useTranslation("common");
  const navigate = useNavigate();
  const terminalTheme = useTerminalThemeContext();
  const aboutDialog = useAboutContext();
  const preferences = useCookieConsentContext();
  const systemInfo = use(SystemInfoContext);
  const { theme, setTheme } = useTheme();
  const { isMobile } = useSidebar();

  const disconnect = useDisconnectSession();
  const openFolder = useAtomSet(openDesktopFolderAtom);
  if (!preferences) return <ProviderUnavailable name="cookies" />;
  const { openCookiePreferences } = preferences;
  if (!aboutDialog) return <ProviderUnavailable name="about" />;
  const { openAbout } = aboutDialog;
  if (!terminalTheme) return <ProviderUnavailable name="theme" />;

  return (
    <SidebarMenu>
      <IntegratedServerDiagnosticsDialog
        open={diagnosticsOpen}
        onOpenChange={setDiagnosticsOpen}
      />
      <SidebarMenuItem>
        <DropdownMenu>
          <Suspense fallback={<SidebarAccountButtonSkeleton />}>
            <SidebarAccountButton />
          </Suspense>
          <DropdownMenuContent
            className="w-(--anchor-width) min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="p-0 font-normal">
                <Suspense fallback={<DropdownAccountHeaderSkeleton />}>
                  <DropdownAccountHeader />
                </Suspense>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <PaintRollerIcon />
                  {t("userSidebar.theme.title")}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={theme}
                      onValueChange={(value: unknown) => {
                        if (typeof value === "string" && value) {
                          setTheme(value);
                        }
                      }}
                    >
                      <DropdownMenuRadioItem value="system">
                        <SunMoonIcon className="mr-1 h-4" />
                        {t("userSidebar.theme.system")}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="dark">
                        <MoonIcon className="mr-1 h-4" />
                        {t("userSidebar.theme.dark")}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="light">
                        <SunIcon className="mr-1 h-4" />
                        {t("userSidebar.theme.light")}
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <LaptopMinimalIcon />
                  {t("userSidebar.terminal.title")}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={terminalTheme.value}
                      onValueChange={(value: unknown) => {
                        if (typeof value === "string" && value) {
                          setTerminalTheme(value);
                          terminalTheme.setter(value);
                        }
                      }}
                    >
                      {flavorEntries.map((entry) => (
                        <DropdownMenuRadioItem key={entry[0]} value={entry[0]}>
                          {entry[1].emoji} {entry[1].name}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <LanguagesIcon />
                  {t("locale")}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={i18n.resolvedLanguage ?? i18n.language}
                      onValueChange={(value: unknown) => {
                        if (typeof value === "string" && value) {
                          void i18n.changeLanguage(value);
                        }
                      }}
                      className="grid grid-cols-1 md:grid-cols-2"
                    >
                      {(i18n.options.supportedLngs || [])
                        .filter((lang) => lang !== "cimode")
                        .map((lang) => (
                          <DropdownMenuRadioItem key={lang} value={lang}>
                            {languageEmoji(lang)} {getLanguageName(lang, lang)}
                          </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        render={
                          <ExternalLink href="https://translate.soulfiremc.com?utm_source=soulfire-client&utm_medium=app&utm_campaign=settings-translate" />
                        }
                      >
                        <HeartHandshakeIcon />
                        {t("userSidebar.helpTranslate")}
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            </DropdownMenuGroup>
            {isDesktopApp() && systemInfo && (
              <>
                <DropdownMenuSeparator />
                <CastMenuEntry />
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => {
                      openFolder("config");
                    }}
                  >
                    <FolderIcon />
                    {t("userSidebar.configDir")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      openFolder("data");
                    }}
                  >
                    <FolderIcon />
                    {t("userSidebar.dataDir")}
                  </DropdownMenuItem>
                  {getServerType() === "integrated" && (
                    <>
                      <DropdownMenuItem
                        onClick={() => {
                          forkApp(
                            externalCall(() =>
                              desktop.integratedServer.openDataDirectory(),
                            ).pipe(
                              Effect.catch(({ cause: error }) =>
                                Effect.sync(() =>
                                  toast.error(
                                    t(
                                      "integratedDiagnostics.openDirectoryError",
                                    ),
                                    { description: String(error) },
                                  ),
                                ),
                              ),
                            ),
                          );
                        }}
                      >
                        <FolderIcon />
                        {t("integratedDiagnostics.openDirectory")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => {
                          setDiagnosticsOpen(true);
                        }}
                      >
                        <ActivityIcon />
                        {t("integratedDiagnostics.title")}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuGroup>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                render={
                  <ExternalLink href="https://soulfiremc.com/pricing?utm_source=soulfire-client&utm_medium=app&utm_campaign=account-menu-support" />
                }
              >
                <HeartHandshakeIcon />
                {t("userSidebar.supportSoulFire")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={openAbout}>
                <CircleHelpIcon />
                {t("userSidebar.about")}
              </DropdownMenuItem>
              {isPostHogConfigured && (
                <DropdownMenuItem onClick={openCookiePreferences}>
                  <CookieIcon />
                  {t("analyticsConsent.preferences")}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {isImpersonating() && (
                <DropdownMenuItem
                  onClick={() => {
                    stopImpersonation();
                    void navigate({
                      to: "/user",
                      replace: true,
                      reloadDocument: true,
                    });
                  }}
                >
                  <VenetianMaskIcon />
                  {t("userSidebar.stopImpersonating")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => {
                  void disconnect();
                }}
              >
                <LogOutIcon />
                {t("userSidebar.logOut")}
              </DropdownMenuItem>
              {isDesktopApp() && (
                <DropdownMenuItem
                  onClick={() => {
                    void desktop.app.quit();
                  }}
                >
                  <PowerIcon />
                  {t("userSidebar.exit")}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
