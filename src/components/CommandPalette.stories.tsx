import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  QueryClient,
  QueryClientProvider,
  queryOptions,
} from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useSearch,
} from "@tanstack/react-router";
import { RegistryProvider } from "@effect/atom-react";
import { Effect, Layer, Option } from "effect";
import { parseJson, stringifyJson } from "@/lib/json";
import { useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import { CommandPaletteProvider } from "@/components/command-palette";
import { AboutContext } from "@/components/dialog/about-context";
import { CreateInstanceContext } from "@/components/dialog/create-instance-context";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { TransportContext } from "@/components/providers/transport-context";
import UserPageLayout from "@/components/nav/user/user-page-layout";
import {
  AdminSettingsPageComponent,
  InstanceSettingsPageComponent,
} from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Sidebar,
  SidebarContent,
  SidebarInset,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { demoServerSettingsDefinitions } from "@/demo-data";
import {
  BotDesiredState,
  BotRuntimeState,
  BotService,
} from "@/generated/soulfire/bot_pb";
import { ClientDataResponseSchema } from "@/generated/soulfire/client_pb";
import {
  GlobalPermission,
  InstancePermission,
  SettingsDefinitionSchema,
  SettingsPageSchema,
  type SettingsPage,
} from "@/generated/soulfire/common_pb";
import {
  InstanceInfoSchema,
  InstanceListResponseSchema,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import { ScriptService } from "@/generated/soulfire/script_pb";
import { ServerService } from "@/generated/soulfire/server_pb";
import { palettePinKey } from "@/lib/command-palette-pins";
import { isMac } from "@/lib/desktop";
import { runQueryEffect } from "@/lib/effect-query.ts";
import { fetchInstanceInfo } from "@/lib/instance-info-query";
import { guidedTableValidateSearch } from "@/lib/parsers";
import { serverInfoQueryOptions } from "@/lib/server-info-query";
import { PAGE_HIDDEN_SETTINGS } from "@/lib/settings-discovery";
import { parseSettingFocusSearch } from "@/lib/settings-focus";
import type { InstanceInfoQueryData } from "@/lib/types";
import { assertDefined } from "@/lib/assert-defined";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

function InstanceSettingsStoryPage({ data }: { data: SettingsPage }) {
  const search = useSearch({
    from: "/_dashboard/instance/$instance/settings/$pageId",
  });
  return (
    <InstanceSettingsPageComponent
      data={data}
      focusSetting={
        search.focusNamespace && search.focusKey
          ? { namespace: search.focusNamespace, key: search.focusKey }
          : undefined
      }
    />
  );
}

function AccountsStoryPage({ data }: { data: SettingsPage }) {
  const search = useSearch({
    from: "/_dashboard/instance/$instance/accounts",
  });
  return (
    <InstanceSettingsPageComponent
      data={data}
      disabledIds={PAGE_HIDDEN_SETTINGS["account"]}
      focusSetting={
        search.focusNamespace && search.focusKey
          ? { namespace: search.focusNamespace, key: search.focusKey }
          : undefined
      }
    />
  );
}

function AdminSettingsStoryPage({ data }: { data: SettingsPage }) {
  const search = useSearch({
    from: "/_dashboard/user/admin/settings/$pageId",
  });
  return (
    <AdminSettingsPageComponent
      data={data}
      focusSetting={
        search.focusNamespace && search.focusKey
          ? { namespace: search.focusNamespace, key: search.focusKey }
          : undefined
      }
    />
  );
}

// The menu uses Command on macOS and Ctrl elsewhere.
const MODIFIER = isMac ? "Meta" : "Control";
const OPEN_SHORTCUT = `{${MODIFIER}>}k{/${MODIFIER}}`;
const PIN_SHORTCUT = `{${MODIFIER}>}p{/${MODIFIER}}`;
const SIDEBAR_SHORTCUT = `{${MODIFIER}>}b{/${MODIFIER}}`;

const createProject = fn<() => void>();
const loadProjects = fn();
const loadProjectInfo = fn();
const loadBots = fn();
const setDesiredState = fn();
const restartBots = fn();
const deactivateScript = fn();
const loadServerInfo = fn();
const abortedProjectInfo = fn();
let activeQueryClient: QueryClient | undefined;
let readRouteSearch: (() => Record<string, unknown>) | undefined;
let projectRequests = { running: 0, max: 0 };
const focusPage = create(SettingsPageSchema, {
  id: "bot",
  pageName: "Bot settings",
  entries: [
    { namespace: "bot", key: "read-timeout" },
    { namespace: "bot", key: "protocol" },
  ],
});
const accountPage = create(SettingsPageSchema, {
  id: "account",
  pageName: "Account settings",
  entries: [
    { namespace: "account", key: "shuffle-accounts" },
    { namespace: "account", key: "account-import-concurrency" },
  ],
});
const projectDefinitions = [
  create(SettingsDefinitionSchema, {
    id: { namespace: "bot", key: "read-timeout" },
    type: {
      case: "int",
      value: {
        uiName: "Read Timeout",
        description: "Seconds to wait for a server response",
        def: 30,
        min: 0,
        max: 120,
        step: 1,
      },
    },
  }),
  create(SettingsDefinitionSchema, {
    id: { namespace: "bot", key: "protocol" },
    type: {
      case: "combo",
      value: {
        uiName: "Game version",
        options: [{ id: "1.21.4", displayName: "Java Edition 1.21.4" }],
        def: "1.21.4",
      },
    },
  }),
  create(SettingsDefinitionSchema, {
    id: { namespace: "account", key: "shuffle-accounts" },
    type: {
      case: "bool",
      value: { uiName: "Shuffle accounts", description: "Random order" },
    },
  }),
  create(SettingsDefinitionSchema, {
    id: { namespace: "account", key: "account-import-concurrency" },
    type: { case: "int", value: { uiName: "Import concurrency", def: 4 } },
  }),
];
const serverPage = create(SettingsPageSchema, {
  id: "server",
  pageName: "Server settings",
  entries: demoServerSettingsDefinitions
    .filter((definition) => definition.id?.namespace === "server")
    .slice(0, 1)
    .map((definition) =>
      assertDefined(definition.id, "Expected definition.id to exist"),
    ),
});
const serverField = assertDefined(
  demoServerSettingsDefinitions.find(
    (definition) => definition.id?.key === serverPage.entries[0]?.key,
  ),
  "Expected demoServerSettingsDefinitions.find((definition) => defini... to exist",
);
const grant = (permissions: InstancePermission[]) =>
  permissions.map((instancePermission) => ({
    instancePermission,
    granted: true,
  }));
const permissions = [
  InstancePermission.READ_INSTANCE,
  InstancePermission.READ_BOT_INFO,
  InstancePermission.INSTANCE_SUBSCRIBE_LOGS,
];
const minePermissions = grant([
  InstancePermission.READ_INSTANCE,
  InstancePermission.READ_BOT_INFO,
  InstancePermission.CONTROL_BOTS,
  InstancePermission.EXECUTE_SCRIPTS,
]);
const projectData = create(InstanceListResponseSchema, {
  instances: [
    {
      id: "farm",
      friendlyName: "Test farm",
      instancePermissions: grant(permissions),
    },
    {
      id: "mine",
      friendlyName: "Mine site",
      icon: "pickaxe",
      instancePermissions: minePermissions,
    },
  ],
});
const current: InstanceInfoQueryData = {
  ...create(InstanceInfoSchema, {
    friendlyName: "Test farm",
    instancePermissions: projectData.instances[0]?.instancePermissions ?? [],
  }),
  id: "farm",
  profile: { accounts: [], proxies: [], settings: {} },
};
const mineBots = [
  ["a", "Alpha"],
  ["b", "Beta"],
  ["c", "Gamma"],
  ["d", "Delta"],
] as const;
const running = {
  desiredState: BotDesiredState.RUNNING,
  runtimeState: BotRuntimeState.RUNNING,
};

function createStoryTransport({
  projectFailure = false,
  operationFailure = false,
  slowProjects = false,
}: {
  projectFailure?: boolean;
  operationFailure?: boolean;
  slowProjects?: boolean;
}) {
  let projectAttempts = 0;
  return createRouterTransport((router) => {
    router.service(ServerService, {
      getServerInfo: () => {
        loadServerInfo();
        return {
          config: { settings: [] },
          serverSettings: [serverPage],
          settingsDefinitions: demoServerSettingsDefinitions,
        };
      },
    });
    router.service(ScriptService, {
      listScripts: (request) => ({
        scripts:
          request.instanceId === "mine"
            ? [{ id: "auto", name: "Auto mine", paused: false }]
            : [{ id: "script-1", name: "Reconnect test" }],
      }),
      deactivateScript: (request) => {
        deactivateScript({
          instanceId: request.instanceId,
          scriptId: request.scriptId,
        });
        return {};
      },
    });
    router.service(InstanceService, {
      getInstanceInfo: (request, context) =>
        runStoryEffect(
          Effect.gen(function* () {
            loadProjectInfo(request.id);
            if (projectFailure && projectAttempts++ === 0)
              return yield* Effect.fail(
                new ConnectError("Project unavailable", Code.Unavailable),
              );
            if (slowProjects) {
              projectRequests.running++;
              projectRequests.max = Math.max(
                projectRequests.max,
                projectRequests.running,
              );
              // Answer after 150 ms unless the client cancels the request first.
              yield* Effect.callback<never, ConnectError>((resume) => {
                context.signal.addEventListener("abort", () => {
                  abortedProjectInfo(request.id);
                  resume(
                    Effect.fail(new ConnectError("Cancelled", Code.Canceled)),
                  );
                });
              }).pipe(
                Effect.timeoutOrElse({
                  duration: "150 millis",
                  orElse: () => Effect.void,
                }),
                Effect.ensuring(
                  Effect.sync(() => {
                    projectRequests.running--;
                  }),
                ),
              );
            }
            return {
              result: {
                case: "info",
                value: {
                  friendlyName: "Mine site",
                  icon: "pickaxe",
                  instancePermissions: minePermissions,
                  instanceSettings: [focusPage, accountPage],
                  settingsDefinitions: projectDefinitions,
                  config: {
                    accounts: mineBots.map(([profileId, lastKnownName]) => ({
                      profileId,
                      lastKnownName,
                      accountData: { case: "offlineJavaData", value: {} },
                    })),
                  },
                },
              },
            };
          }),
        ),
    });
    router.service(BotService, {
      getBotList: (request) => {
        loadBots(request.instanceId);
        return {
          bots:
            request.instanceId === "mine"
              ? [
                  { profileId: "a", isOnline: true, status: running },
                  { profileId: "b", isOnline: true, status: running },
                  {
                    profileId: "c",
                    status: {
                      desiredState: BotDesiredState.RUNNING,
                      runtimeState: BotRuntimeState.FAILED,
                    },
                  },
                ]
              : [],
        };
      },
      setBotsDesiredState: (request) => {
        setDesiredState({
          instanceId: request.instanceId,
          botIds: request.botIds,
          desiredState: request.desiredState,
        });
        if (operationFailure)
          return runStoryEffect(
            Effect.fail(new ConnectError("Bot control failed", Code.Internal)),
          );
        return {
          bots: request.botIds.map((profileId) => ({ profileId })),
        };
      },
      restartBots: (request) => {
        restartBots({ instanceId: request.instanceId, botIds: request.botIds });
        return {
          bots: request.botIds.map((profileId) => ({ profileId })),
        };
      },
    });
  });
}
type StoryTransport = ReturnType<typeof createStoryTransport>;

function Shell({ transport }: { transport: StoryTransport }) {
  const [aboutOpen, setAboutOpen] = useState(false);
  return (
    <RegistryProvider
      initialValues={[
        [
          appRuntime.layer,
          Layer.succeed(ServerTransport, {
            current: Effect.succeed(transport),
          }),
        ],
      ]}
    >
      <ThemeProvider
        attribute="class"
        defaultTheme="light"
        enableSystem={false}
      >
        <TransportContext value={transport}>
          <AboutContext
            value={{
              openAbout: () => {
                setAboutOpen(true);
              },
            }}
          >
            <CreateInstanceContext
              value={{ openCreateInstance: createProject }}
            >
              <CommandPaletteProvider>
                <SidebarProvider defaultOpen={false}>
                  <Sidebar collapsible="icon">
                    <SidebarContent />
                  </Sidebar>
                  <SidebarInset>
                    <UserPageLayout
                      showUserCrumb={false}
                      pageName="A page with a long name that must give way to search"
                    >
                      <div className="flex flex-col gap-4">
                        <h1>Command menu test</h1>
                        <Input aria-label="Editor" placeholder="Type here" />
                        <Button
                          onClick={() => {
                            setAboutOpen(true);
                          }}
                        >
                          Open another dialog
                        </Button>
                        <Outlet />
                      </div>
                    </UserPageLayout>
                  </SidebarInset>
                </SidebarProvider>
              </CommandPaletteProvider>
            </CreateInstanceContext>
            <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
              <DialogContent>
                <DialogTitle>About SoulFire</DialogTitle>
                <DialogDescription>
                  Another dialog for testing focus and shortcuts.
                </DialogDescription>
              </DialogContent>
            </Dialog>
          </AboutContext>
        </TransportContext>
      </ThemeProvider>
    </RegistryProvider>
  );
}

function Example({
  queryFailure = false,
  projectFailure = false,
  operationFailure = false,
  manyProjects = false,
  slowProjects = false,
  serverAccess = false,
  initialPath = "/instance/farm",
}: {
  queryFailure?: boolean;
  projectFailure?: boolean;
  operationFailure?: boolean;
  manyProjects?: boolean;
  slowProjects?: boolean;
  serverAccess?: boolean;
  initialPath?: string;
}) {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [setup] = useState(() => {
    const transport = createStoryTransport({
      projectFailure,
      operationFailure,
      slowProjects,
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    activeQueryClient = queryClient;
    let attempts = 0;
    const instanceListQueryOptions = queryOptions({
      queryKey: ["instance-list", queryFailure, manyProjects],
      queryFn: () => {
        loadProjects();
        if (queryFailure && attempts++ === 0)
          return runStoryEffect(Effect.die(new Error("Projects unavailable")));
        return manyProjects
          ? create(InstanceListResponseSchema, {
              instances: [
                ...projectData.instances,
                ...Array.from({ length: 20 }, (_, id) => ({
                  id: `extra-${id}`,
                  friendlyName: `Extra project ${id}`,
                  instancePermissions: grant([
                    InstancePermission.READ_INSTANCE,
                  ]),
                })),
              ],
            })
          : projectData;
      },
    });
    const clientDataQueryOptions = queryOptions({
      queryKey: ["client-data", serverAccess],
      queryFn: () =>
        create(ClientDataResponseSchema, {
          id: "palette-story",
          serverPermissions: [
            GlobalPermission.CREATE_INSTANCE,
            ...(serverAccess ? [GlobalPermission.READ_SERVER_CONFIG] : []),
          ].map((globalPermission) => ({ globalPermission, granted: true })),
        }),
    });
    const instanceInfoQueryOptions = (id: string) =>
      queryOptions({
        queryKey: ["instance-info", id],
        queryFn: ({ signal }) =>
          runQueryEffect(
            id === "farm"
              ? Effect.succeed(current)
              : fetchInstanceInfo(transport, id, queryClient, signal),
            signal,
          ),
      });
    const root = createRootRoute();
    const dashboard = createRoute({
      getParentRoute: () => root,
      id: "_dashboard",
      beforeLoad: () => ({ clientDataQueryOptions, instanceListQueryOptions }),
      component: () => <Shell transport={transport} />,
    });
    const user = createRoute({
      getParentRoute: () => dashboard,
      path: "/user",
      component: () => <p>Projects page</p>,
    });
    const instance = createRoute({
      getParentRoute: () => dashboard,
      path: "/instance/$instance",
      beforeLoad: ({ params }) => ({
        instanceInfoQueryOptions: instanceInfoQueryOptions(params.instance),
      }),
      component: Outlet,
    });
    const overview = createRoute({
      getParentRoute: () => instance,
      path: "/",
      component: () => <p>Project overview</p>,
    });
    const terminal = createRoute({
      getParentRoute: () => instance,
      path: "/terminal",
      component: () => <p>Project terminal page</p>,
    });
    const settings = createRoute({
      getParentRoute: () => instance,
      path: "/settings/$pageId",
      validateSearch: parseSettingFocusSearch,
      component: () => <InstanceSettingsStoryPage data={focusPage} />,
    });
    const accounts = createRoute({
      getParentRoute: () => instance,
      path: "/accounts",
      validateSearch: guidedTableValidateSearch,
      component: () => <AccountsStoryPage data={accountPage} />,
    });
    const admin = createRoute({
      getParentRoute: () => dashboard,
      path: "/user/admin",
      beforeLoad: () => ({
        serverInfoQueryOptions: serverInfoQueryOptions(transport),
      }),
      component: Outlet,
    });
    const adminSettings = createRoute({
      getParentRoute: () => admin,
      path: "/settings/$pageId",
      validateSearch: parseSettingFocusSearch,
      component: () => <AdminSettingsStoryPage data={serverPage} />,
    });
    const router = createRouter({
      history: createMemoryHistory({ initialEntries: [initialPath] }),
      routeTree: root.addChildren([
        dashboard.addChildren([
          user,
          admin.addChildren([adminSettings]),
          instance.addChildren([overview, terminal, settings, accounts]),
        ]),
      ]),
    });
    readRouteSearch = () => router.state.location.search;
    return { queryClient, router };
  });
  return (
    <QueryClientProvider client={setup.queryClient}>
      {/* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the story router is not the registered app router */}
      <RouterProvider router={setup.router as never} />
    </QueryClientProvider>
  );
}

const meta = {
  title: "Navigation/Command menu",
  component: Example,
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    activeQueryClient = undefined;
    readRouteSearch = undefined;
    projectRequests = { running: 0, max: 0 };
    for (const mock of [
      loadServerInfo,
      abortedProjectInfo,
      loadProjects,
      createProject,
      loadProjectInfo,
      loadBots,
      setDesiredState,
      restartBots,
      deactivateScript,
    ])
      mock.mockClear();
  },
} satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SearchAndNavigate: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const page = within(document.body);
    yield* perform(() => canvas.findByText("Project overview"));
    yield* perform(() => expect(loadProjects).not.toHaveBeenCalled());
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    const dialog = yield* perform(() =>
      page.findByRole("dialog", { name: "Command menu" }),
    );
    const input = within(dialog).getByRole("combobox", {
      name: "Command menu",
    });
    yield* perform(() => expect(input).toHaveFocus());
    yield* perform(() =>
      within(dialog).findByRole("button", {
        name: "Change search scope, current: All projects",
      }),
    );
    yield* perform(() =>
      within(dialog).findByRole("option", { name: /Overview.*Test farm/u }),
    );
    yield* perform(() => userEvent.type(input, "qqqqqq"));
    yield* perform(() => within(dialog).findByText("No matching results"));
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "farm"));
    yield* perform(() =>
      within(dialog).findByRole("option", { name: /Terminal.*Test farm/u }),
    );
    yield* perform(() => userEvent.keyboard("{ArrowDown}"));
    yield* perform(() =>
      expect(
        within(dialog).getByRole("option", { name: /Terminal.*Test farm/u }),
      ).toHaveAttribute("aria-selected", "true"),
    );
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "farm console"));
    yield* perform(() =>
      within(dialog).findByRole("option", { name: /Terminal.*Test farm/u }),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => canvas.findByText("Project terminal page"));
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: /^Search (Ctrl\+|⌘)K$/u }),
      ),
    );
    const reopened = yield* perform(() =>
      page.findByRole("dialog", { name: "Command menu" }),
    );
    const recentGroup = within(reopened).getByRole("group", {
      name: "Recent destinations",
    });
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(recentGroup).getByRole("option", {
            name: /Terminal.*Test farm/u,
          }),
        ).toBeVisible(),
      ),
    );
    yield* perform(() =>
      userEvent.click(
        within(reopened).getByRole("option", { name: "Projects" }),
      ),
    );
    yield* perform(() => canvas.findByText("Projects page"));
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    const globalDialog = yield* perform(() =>
      page.findByRole("dialog", {
        name: "Command menu",
      }),
    );
    yield* perform(() =>
      expect(
        within(globalDialog).queryByRole("group", { name: "Current project" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      within(globalDialog).findByRole("option", { name: "Use dark theme" }),
    );
  }),
};

export const ShortcutsAndActions: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const trigger = yield* perform(() =>
      canvas.findByRole("button", {
        name: /^Search (Ctrl\+|⌘)K$/u,
      }),
    );
    yield* perform(() => userEvent.click(trigger));
    let dialog = yield* perform(() =>
      page.findByRole("dialog", { name: "Command menu" }),
    );
    yield* perform(() =>
      userEvent.type(within(dialog).getByRole("combobox"), "dark theme"),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() => expect(document.documentElement).toHaveClass("dark")),
    );
    yield* perform(() => closed());
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("heading", { name: "Command menu test" }),
      ),
    );
    yield* perform(() => userEvent.keyboard("{Shift}{Shift}"));
    dialog = yield* perform(() =>
      page.findByRole("dialog", { name: "Command menu" }),
    );
    yield* perform(() =>
      userEvent.type(within(dialog).getByRole("combobox"), "create project"),
    );
    yield* perform(() =>
      within(dialog).findByRole("option", {
        name: "Create project",
        selected: true,
      }),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() =>
      waitFor(() => expect(createProject).toHaveBeenCalledOnce()),
    );
    // Focus returns when the closing menu leaves, so wait before moving it.
    yield* perform(() =>
      waitFor(() =>
        expect(
          page.queryByRole("dialog", { name: "Command menu" }),
        ).not.toBeInTheDocument(),
      ),
    );
    const editor = canvas.getByRole("textbox", { name: "Editor" });
    yield* perform(() => userEvent.click(editor));
    yield* perform(() => userEvent.keyboard("{Shift}{Shift}"));
    yield* perform(() =>
      waitFor(() =>
        expect(
          page.queryByRole("combobox", { name: "Command menu" }),
        ).not.toBeInTheDocument(),
      ),
    );
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    yield* perform(() => page.findByRole("dialog", { name: "Command menu" }));
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    yield* perform(() => waitFor(() => expect(editor).toHaveFocus()));
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    yield* perform(() => page.findByRole("dialog", { name: "Command menu" }));
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => waitFor(() => expect(editor).toHaveFocus()));
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    dialog = yield* perform(() =>
      page.findByRole("dialog", { name: "Command menu" }),
    );
    yield* perform(() =>
      userEvent.type(within(dialog).getByRole("combobox"), "about"),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    const about = yield* perform(() =>
      page.findByRole("dialog", { name: "About SoulFire" }),
    );
    yield* perform(() =>
      waitFor(() => expect(about.contains(document.activeElement)).toBe(true)),
    );
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    yield* perform(() =>
      waitFor(() =>
        expect(
          page.queryByRole("combobox", { name: "Command menu" }),
        ).not.toBeInTheDocument(),
      ),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
  }),
};

export const ReopenRightAfterClose: Story = {
  play: storyPlay(function* (context) {
    const { userEvent } = context;
    const { input } = yield* openMenu(context);
    // Closing removes the focused search field. Opening again at once must
    // keep focus in the new field, so typing reaches it.
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    const reopened = within(document.body).getByRole("combobox", {
      name: "Command menu",
    });
    yield* perform(() => expect(reopened).not.toBe(input));
    yield* perform(() => userEvent.keyboard("dark theme"));
    yield* perform(() => expect(reopened).toHaveFocus());
    yield* perform(() => expect(reopened).toHaveValue("dark theme"));
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
  }),
};

export const QueryFailureAndRetry: Story = {
  args: { queryFailure: true },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const searchButton = yield* perform(() =>
      canvas.findByRole("button", { name: /^Search (Ctrl\+|⌘)K$/u }),
    );
    yield* perform(() => userEvent.click(searchButton));
    const dialog = yield* perform(() =>
      page.findByRole("dialog", { name: "Command menu" }),
    );
    yield* perform(() =>
      within(dialog).findByText("Some results could not load."),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(dialog).getByRole("option", { name: "Use dark theme" }),
        ).toBeVisible(),
      ),
    );
    yield* perform(() =>
      userEvent.click(within(dialog).getByRole("button", { name: "Retry" })),
    );
    yield* perform(() =>
      within(dialog).findByRole("option", { name: /Terminal.*Test farm/u }),
    );
    yield* perform(() =>
      expect(
        within(dialog).queryByText("Some results could not load."),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
  }),
};

type Play = NonNullable<Story["play"]>;
type PlayContext = Parameters<Play>[0];

const openMenu = Effect.fn("openMenu")(function* ({
  canvasElement,
  userEvent,
}: PlayContext) {
  yield* perform(() => within(canvasElement).findByText("Project overview"));
  yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
  const dialog = yield* perform(() =>
    within(document.body).findByRole("dialog", {
      name: "Command menu",
    }),
  );
  const menu = within(dialog);
  const input = menu.getByRole("combobox", { name: "Command menu" });
  yield* perform(() =>
    waitFor(() =>
      runStoryEffect(
        Effect.gen(function* () {
          yield* perform(() => expect(dialog).toBeVisible());
          yield* perform(() => expect(input).toHaveFocus());
        }),
      ),
    ),
  );
  return { dialog, menu, input };
});

const browseMine = Effect.fn("browseMine")(function* (
  context: PlayContext,
  { menu, input }: Effect.Success<ReturnType<typeof openMenu>>,
) {
  const scopeButton = yield* perform(() =>
    menu.findByRole("button", {
      name: "Change search scope, current: All projects",
    }),
  );
  yield* perform(() => context.userEvent.click(scopeButton));
  yield* perform(() => waitFor(() => expect(input).toHaveFocus()));
  yield* perform(() =>
    expect(input).toHaveAttribute("placeholder", "Search projects..."),
  );
  yield* perform(() => context.userEvent.type(input, "mine"));
  const browseProjectOption = yield* perform(() =>
    menu.findByRole("option", { name: /Browse project.*Mine site/u }),
  );
  yield* perform(() => context.userEvent.click(browseProjectOption));
  yield* perform(() =>
    menu.findByRole("button", {
      name: "Change search scope, current: Mine site",
    }),
  );
  yield* perform(() => waitFor(() => expect(input).toHaveFocus()));
});

const closed = () =>
  waitFor(() =>
    expect(
      within(document.body).queryByRole("combobox", { name: "Command menu" }),
    ).not.toBeInTheDocument(),
  );

export const SidebarShortcutWaitsForOpenMenu: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    yield* perform(() => canvas.findByText("Project overview"));
    const sidebar = assertDefined(
      canvasElement.querySelector<HTMLElement>('[data-slot="sidebar"]'),
      "Expected the sidebar to render",
    );
    yield* perform(() =>
      expect(sidebar).toHaveAttribute("data-state", "collapsed"),
    );
    yield* perform(() => userEvent.keyboard(OPEN_SHORTCUT));
    yield* perform(() =>
      within(document.body).findByRole("dialog", { name: "Command menu" }),
    );
    yield* perform(() => userEvent.keyboard(SIDEBAR_SHORTCUT));
    yield* perform(() =>
      expect(sidebar).toHaveAttribute("data-state", "collapsed"),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
    yield* perform(() => userEvent.keyboard(SIDEBAR_SHORTCUT));
    yield* perform(() =>
      expect(sidebar).toHaveAttribute("data-state", "expanded"),
    );
  }),
};

export const BrowseProjectInPlace: Story = {
  play: storyPlay(function* (context) {
    const canvas = within(context.canvasElement);
    const { userEvent } = context;
    const opened = yield* openMenu(context);
    const { dialog, menu, input } = opened;
    // Other projects load nothing until the user searches or chooses one.
    yield* perform(() => expect(loadProjectInfo).not.toHaveBeenCalled());
    yield* perform(() => expect(loadBots).not.toHaveBeenCalled());
    yield* browseMine(context, opened);
    yield* perform(() =>
      expect(input).toHaveAttribute("placeholder", "Search in Mine site..."),
    );
    yield* perform(() =>
      menu.findByRole("option", {
        name: /^Overview.*Mine site/u,
        selected: true,
      }),
    );
    yield* perform(() =>
      menu.findByRole("option", { name: /Alpha.*Connected/u }),
    );
    yield* perform(() =>
      expect(
        menu.getByRole("option", { name: /Gamma.*Failed/u }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        menu.getByRole("option", { name: /Delta.*Stopped/u }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        menu.getByRole("option", { name: /Auto mine.*On/u }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        menu.queryByRole("option", { name: /Terminal/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledOnce());
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledWith("mine"));
    yield* perform(() => expect(loadBots).toHaveBeenCalledWith("mine"));
    yield* perform(() =>
      expect(canvas.getByText("Project overview")).toBeVisible(),
    );

    yield* perform(() => userEvent.type(input, "overview"));
    yield* perform(() =>
      menu.findByRole("option", { name: /Overview.*Mine site/u }),
    );
    yield* perform(() => userEvent.clear(input));
    // Backspace in an empty search returns to all results.
    yield* perform(() => userEvent.keyboard("{Backspace}"));
    yield* perform(() =>
      menu.findByRole("button", {
        name: "Change search scope, current: All projects",
      }),
    );
    yield* perform(() =>
      menu.findByRole("option", { name: /Terminal.*Test farm/u }),
    );

    yield* browseMine(context, opened);
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() =>
      menu.findByRole("button", {
        name: "Change search scope, current: All projects",
      }),
    );
    yield* perform(() => expect(dialog).toBeVisible());
    yield* browseMine(context, opened);
    yield* perform(() =>
      userEvent.click(
        menu.getByRole("button", { name: "Search all projects" }),
      ),
    );
    yield* perform(() =>
      menu.findByRole("button", {
        name: "Change search scope, current: All projects",
      }),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
    // The project stayed cached, so browsing it again did not refetch.
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledOnce());
    yield* perform(() =>
      expect(canvas.getByText("Project overview")).toBeVisible(),
    );
  }),
};

export const FiltersAndMatchHighlights: Story = {
  play: storyPlay(function* (context) {
    const { userEvent } = context;
    const { menu, input } = yield* openMenu(context);
    yield* perform(() => userEvent.type(input, "console"));
    const terminal = yield* perform(() =>
      menu.findByRole("option", {
        name: /Terminal.*Test farm.*Matches console/u,
      }),
    );
    yield* perform(() =>
      expect(
        within(terminal).getByText("console", { selector: "mark" }),
      ).toBeVisible(),
    );
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "dark"));
    const dark = yield* perform(() =>
      menu.findByRole("option", { name: "Use dark theme" }),
    );
    yield* perform(() =>
      expect(
        within(dark).getByText("dark", { selector: "mark" }),
      ).toBeVisible(),
    );
    yield* perform(() => userEvent.clear(input));

    const filters = menu.getByRole("group", { name: "Result type" });
    yield* perform(() =>
      userEvent.click(within(filters).getByRole("button", { name: "Actions" })),
    );
    yield* perform(() => waitFor(() => expect(input).toHaveFocus()));
    yield* perform(() => menu.findByRole("option", { name: "Use dark theme" }));
    yield* perform(() =>
      expect(
        menu.queryByRole("option", { name: /Terminal/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      userEvent.click(within(filters).getByRole("button", { name: "Scripts" })),
    );
    yield* perform(() =>
      menu.findByRole("option", { name: /Reconnect test/u }),
    );
    yield* perform(() =>
      expect(
        menu.queryByRole("option", { name: "Use dark theme" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      userEvent.click(within(filters).getByRole("button", { name: "All" })),
    );
    yield* perform(() =>
      menu.findByRole("option", { name: /Terminal.*Test farm/u }),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
  }),
};

export const BulkOperationConfirmation: Story = {
  play: storyPlay(function* (context) {
    const { userEvent } = context;
    const page = within(document.body);
    const opened = yield* openMenu(context);
    const { menu, input } = opened;
    yield* browseMine(context, opened);
    yield* perform(() => userEvent.type(input, "stop bots"));
    const stopBotsOption = yield* perform(() =>
      menu.findByRole("option", { name: /Stop 3 bots/u }),
    );
    yield* perform(() => userEvent.click(stopBotsOption));
    let confirmation = yield* perform(() =>
      menu.findByRole("group", {
        name: "Stop 3 bots in Mine site?",
      }),
    );
    const cancel = within(confirmation).getByRole("button", {
      name: "Cancel",
    });
    yield* perform(() => waitFor(() => expect(cancel).toHaveFocus()));
    // Enter on the focused Cancel button must not run the selected result.
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => menu.findByRole("option", { name: /Stop 3 bots/u }));
    yield* perform(() => expect(setDesiredState).not.toHaveBeenCalled());

    yield* perform(() =>
      userEvent.click(menu.getByRole("option", { name: /Stop 3 bots/u })),
    );
    yield* perform(() =>
      menu.findByRole("group", { name: "Stop 3 bots in Mine site?" }),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => menu.findByRole("option", { name: /Stop 3 bots/u }));
    yield* perform(() => expect(setDesiredState).not.toHaveBeenCalled());

    yield* perform(() =>
      userEvent.click(menu.getByRole("option", { name: /Stop 3 bots/u })),
    );
    confirmation = yield* perform(() =>
      menu.findByRole("group", {
        name: "Stop 3 bots in Mine site?",
      }),
    );
    yield* perform(() =>
      userEvent.dblClick(
        within(confirmation).getByRole("button", { name: "Stop bots" }),
      ),
    );
    yield* perform(() => closed());
    yield* perform(() => page.findByText("Stop requested for 3 bots."));
    yield* perform(() => expect(setDesiredState).toHaveBeenCalledOnce());
    yield* perform(() =>
      expect(setDesiredState).toHaveBeenCalledWith({
        instanceId: "mine",
        botIds: ["a", "b", "c"],
        desiredState: BotDesiredState.STOPPED,
      }),
    );
  }),
};

export const PinnedCommandsAndSingleOperations: Story = {
  play: storyPlay(function* (context) {
    const { userEvent } = context;
    const page = within(document.body);
    let opened = yield* openMenu(context);
    yield* browseMine(context, opened);
    yield* perform(() => userEvent.type(opened.input, "restart bot alpha"));
    yield* perform(() =>
      opened.menu.findByRole("option", {
        name: /^Restart bot Alpha/u,
        selected: true,
      }),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => closed());
    yield* perform(() => page.findByText("Restart requested for 1 bot."));
    yield* perform(() => expect(restartBots).toHaveBeenCalledOnce());
    yield* perform(() =>
      expect(restartBots).toHaveBeenCalledWith({
        instanceId: "mine",
        botIds: ["a"],
      }),
    );

    opened = yield* openMenu(context);
    yield* browseMine(context, opened);
    yield* perform(() => userEvent.type(opened.input, "deactivate"));
    yield* perform(() =>
      opened.menu.findByRole("option", {
        name: /^Turn off script Auto mine/u,
        selected: true,
      }),
    );
    yield* perform(() => userEvent.keyboard(PIN_SHORTCUT));
    yield* perform(() =>
      opened.menu.findByRole("button", {
        name: "Unpin Turn off script Auto mine",
      }),
    );
    yield* perform(() =>
      userEvent.click(
        opened.menu.getByRole("button", { name: "Search all projects" }),
      ),
    );
    yield* perform(() => userEvent.type(opened.input, "dark theme"));
    yield* perform(() =>
      opened.menu.findByRole("option", {
        name: "Use dark theme",
        selected: true,
      }),
    );
    yield* perform(() =>
      userEvent.click(
        opened.menu.getByRole("button", { name: "Pin Use dark theme" }),
      ),
    );
    yield* perform(() =>
      opened.menu.findByRole("button", {
        name: "Unpin Use dark theme",
      }),
    );
    yield* perform(() => expect(opened.input).toHaveFocus());
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());

    const stored =
      localStorage.getItem(
        palettePinKey(localStorage.getItem("server-address"), "palette-story"),
      ) ?? "";
    yield* perform(() =>
      expect(parseJson(stored).pipe(Option.getOrThrow)).toEqual([
        { id: "deactivate-script:mine:auto", projectId: "mine" },
        { id: "theme-dark" },
      ]),
    );

    // Project actions stay with their project and appear when it is in scope.
    opened = yield* openMenu(context);
    let pinned = within(
      yield* perform(() => opened.menu.findByRole("group", { name: "Pinned" })),
    );
    yield* perform(() =>
      expect(
        pinned.getByRole("option", { name: "Use dark theme" }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        pinned.queryByRole("option", { name: /Turn off script/u }),
      ).not.toBeInTheDocument(),
    );
    yield* browseMine(context, opened);
    yield* perform(() => userEvent.clear(opened.input));
    pinned = within(
      yield* perform(() => opened.menu.findByRole("group", { name: "Pinned" })),
    );
    const turnOffOption = yield* perform(() =>
      pinned.findByRole("option", {
        name: /^Turn off script Auto mine/u,
      }),
    );
    yield* perform(() => userEvent.click(turnOffOption));
    yield* perform(() => closed());
    yield* perform(() => page.findByText("Script turned off"));
    yield* perform(() => expect(deactivateScript).toHaveBeenCalledOnce());
    yield* perform(() =>
      expect(deactivateScript).toHaveBeenCalledWith({
        instanceId: "mine",
        scriptId: "auto",
      }),
    );
  }),
};

export const ProjectAndOperationErrors: Story = {
  args: { projectFailure: true, operationFailure: true },
  play: storyPlay(function* (context) {
    const { userEvent } = context;
    const page = within(document.body);
    const opened = yield* openMenu(context);
    const { menu, input } = opened;
    yield* browseMine(context, opened);
    yield* perform(() => menu.findByText("Some results could not load."));
    yield* perform(() =>
      expect(
        menu.queryByRole("option", { name: /Alpha/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      userEvent.click(menu.getByRole("button", { name: "Retry" })),
    );
    yield* perform(() =>
      menu.findByRole("option", { name: /Alpha.*Connected/u }),
    );
    yield* perform(() =>
      expect(
        menu.queryByText("Some results could not load."),
      ).not.toBeInTheDocument(),
    );
    // The Retry button that held focus is gone. Typing must still reach the
    // search field without clicking it first.
    yield* perform(() => expect(input).toHaveFocus());
    yield* perform(() => userEvent.keyboard("stop bot alpha"));
    yield* perform(() => expect(input).toHaveValue("stop bot alpha"));
    yield* perform(() =>
      menu.findByRole("option", {
        name: /^Stop bot Alpha/u,
        selected: true,
      }),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => closed());
    yield* perform(() =>
      page.findByText("Could not request bot stop. Try again."),
    );
    yield* perform(() => expect(setDesiredState).toHaveBeenCalledOnce());
  }),
};

export const ExactSettingKeepsFocus: Story = {
  play: storyPlay(function* (context) {
    const opened = yield* openMenu(context);
    yield* browseMine(context, opened);
    yield* perform(() => context.userEvent.type(opened.input, "read timeout"));
    const result = yield* perform(() =>
      opened.menu.findByRole("option", {
        name: /Read Timeout.*Bot settings/u,
      }),
    );
    yield* perform(() => context.userEvent.click(result));
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(document.body).queryByRole("dialog", { name: "Command menu" }),
        ).not.toBeInTheDocument(),
      ),
    );
    const control = yield* perform(() =>
      within(context.canvasElement).findByRole("textbox", {
        name: "Read Timeout",
      }),
    );
    yield* perform(() => waitFor(() => expect(control).toHaveFocus()));
    yield* perform(() =>
      expect(
        within(context.canvasElement).getByRole("group", {
          name: "Read Timeout",
        }),
      ).toHaveAttribute("data-setting-focused", "true"),
    );
    yield* perform(() => expect(setDesiredState).not.toHaveBeenCalled());
  }),
};

export const PermissionRevokedDuringConfirmation: Story = {
  play: storyPlay(function* (context) {
    const opened = yield* openMenu(context);
    yield* browseMine(context, opened);
    yield* perform(() => context.userEvent.type(opened.input, "stop bots"));
    const stopBotsOption = yield* perform(() =>
      opened.menu.findByRole("option", { name: /Stop 3 bots/u }),
    );
    yield* perform(() => context.userEvent.click(stopBotsOption));
    const confirmation = yield* perform(() =>
      opened.menu.findByRole("group", {
        name: "Stop 3 bots in Mine site?",
      }),
    );
    assertDefined(
      activeQueryClient,
      "Expected activeQueryClient to exist",
    ).setQueryData<InstanceInfoQueryData>(
      ["instance-info", "mine"],
      (project) =>
        project
          ? {
              ...project,
              instancePermissions: project.instancePermissions.filter(
                (permission) =>
                  permission.instancePermission !==
                  InstancePermission.CONTROL_BOTS,
              ),
            }
          : project,
    );
    yield* perform(() => within(confirmation).findByRole("alert"));
    yield* perform(() =>
      expect(
        within(confirmation).getByRole("button", { name: "Stop bots" }),
      ).toBeDisabled(),
    );
    yield* perform(() =>
      context.userEvent.click(
        within(confirmation).getByRole("button", { name: "Cancel" }),
      ),
    );
    yield* perform(() => expect(setDesiredState).not.toHaveBeenCalled());
    yield* perform(() => context.userEvent.keyboard("{Escape}{Escape}"));
    yield* perform(() => closed());
  }),
};

export const LargeCatalogIncludesPinsWithinLimit: Story = {
  args: { manyProjects: true },
  play: storyPlay(function* (context) {
    const server = localStorage.getItem("server-address");
    localStorage.setItem(
      palettePinKey(server, "palette-story"),
      stringifyJson([
        { id: "terminal:farm", projectId: "farm" },
        { id: "theme-dark" },
      ]),
    );
    localStorage.setItem(
      `sf-palette-recents:${stringifyJson([server, "palette-story"])}`,
      stringifyJson(["projects", "user-settings"]),
    );
    const opened = yield* openMenu(context);
    yield* perform(() => opened.menu.findByRole("group", { name: "Pinned" }));
    yield* perform(() =>
      waitFor(() =>
        expect(opened.menu.getAllByRole("option")).toHaveLength(80),
      ),
    );
    yield* perform(() =>
      opened.menu.findByText(/\d+ more results\. Refine your search\./u),
    );
    yield* perform(() => context.userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
  }),
};

const searchGlobally = Effect.fn("searchGlobally")(function* (
  context: PlayContext,
  query: string,
) {
  const opened = yield* openMenu(context);
  yield* perform(() =>
    opened.menu.findByRole("button", {
      name: "Change search scope, current: All projects",
    }),
  );
  yield* perform(() => context.userEvent.type(opened.input, query));
  return opened;
});

export const GlobalSettingsWithoutBrowsing: Story = {
  play: storyPlay(function* (context) {
    const { menu, input } = yield* searchGlobally(context, "server response");
    // A description finds a field in another project without browsing it.
    const result = yield* perform(() =>
      menu.findByRole("option", {
        name: /Read Timeout.*Mine site.*Bot settings.*Matches Seconds to wait for a server response/u,
      }),
    );
    yield* perform(() =>
      expect(
        within(result).getByText("Mine site", { exact: true }),
      ).toBeVisible(),
    );
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledOnce());
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledWith("mine"));
    // Live status stays limited to the project in context.
    yield* perform(() => expect(loadBots).not.toHaveBeenCalledWith("mine"));
    yield* perform(() =>
      waitFor(() =>
        expect(
          menu.queryByText(/Searching all projects/u),
        ).not.toBeInTheDocument(),
      ),
    );

    yield* perform(() => context.userEvent.clear(input));
    yield* perform(() => context.userEvent.type(input, "java edition"));
    yield* perform(() =>
      menu.findByRole("option", {
        name: /Game version.*Mine site.*Matches Java Edition 1.21.4/u,
      }),
    );

    // Account fields open above the accounts table. Fields edited in dialogs stay out.
    yield* perform(() => context.userEvent.clear(input));
    yield* perform(() => context.userEvent.type(input, "import concurrency"));
    yield* perform(() => menu.findByText("No matching results"));
    yield* perform(() => context.userEvent.clear(input));
    yield* perform(() => context.userEvent.type(input, "shuffle accounts"));
    const shuffleAccountsOption = yield* perform(() =>
      menu.findByRole("option", {
        name: /^Shuffle accounts.*Mine site.*Account settings/u,
      }),
    );
    yield* perform(() => context.userEvent.click(shuffleAccountsOption));
    yield* perform(() => closed());
    const control = yield* perform(() =>
      within(context.canvasElement).findByRole("switch", {
        name: "Shuffle accounts",
      }),
    );
    yield* perform(() => waitFor(() => expect(control).toHaveFocus()));
    yield* perform(() =>
      expect(
        within(context.canvasElement).queryByText("Import concurrency"),
      ).not.toBeInTheDocument(),
    );
    // A page filter with no match offers the same text to global search.
    const canvas = within(context.canvasElement);
    yield* perform(() =>
      context.userEvent.click(
        canvas.getByRole("button", { name: "Filter this page" }),
      ),
    );
    yield* perform(() =>
      context.userEvent.type(
        canvas.getByRole("searchbox", { name: "Filter this page" }),
        "server response",
      ),
    );
    yield* perform(() =>
      context.userEvent.click(
        canvas.getByRole("button", { name: "Search everywhere" }),
      ),
    );
    const reopened = within(
      yield* perform(() =>
        within(document.body).findByRole("dialog", {
          name: "Command menu",
        }),
      ),
    );
    yield* perform(() =>
      expect(
        reopened.getByRole("combobox", { name: "Command menu" }),
      ).toHaveValue("server response"),
    );
    yield* perform(() =>
      reopened.findByRole("option", { name: /Read Timeout.*Mine site/u }),
    );
    yield* perform(() => context.userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
    // Without READ_SERVER_CONFIG, server metadata is never requested.
    yield* perform(() => expect(loadServerInfo).not.toHaveBeenCalled());
    yield* perform(() => expect(setDesiredState).not.toHaveBeenCalled());
  }),
};

export const SamePageSettingKeepsTableFilters: Story = {
  args: {
    initialPath: "/instance/mine/accounts?page=3&perPage=25&sort=lastKnownName",
  },
  play: storyPlay(function* (context) {
    const canvas = within(context.canvasElement);
    yield* perform(() =>
      canvas.findByRole("switch", { name: "Shuffle accounts" }),
    );
    yield* perform(() =>
      context.userEvent.click(
        canvas.getByRole("button", { name: /^Search (Ctrl\+|⌘)K$/u }),
      ),
    );
    const menu = within(
      yield* perform(() =>
        within(document.body).findByRole("dialog", {
          name: "Command menu",
        }),
      ),
    );
    const input = menu.getByRole("combobox", { name: "Command menu" });
    yield* perform(() => waitFor(() => expect(input).toHaveFocus()));
    yield* perform(() => context.userEvent.type(input, "shuffle accounts"));
    const shuffleAccountsOption = yield* perform(() =>
      menu.findByRole("option", {
        name: /^Shuffle accounts.*Mine site/u,
      }),
    );
    yield* perform(() => context.userEvent.click(shuffleAccountsOption));
    yield* perform(() => closed());
    yield* perform(() =>
      waitFor(() =>
        expect(
          canvas.getByRole("switch", { name: "Shuffle accounts" }),
        ).toHaveFocus(),
      ),
    );
    yield* perform(() =>
      expect(readRouteSearch?.()).toEqual({
        page: 3,
        perPage: 25,
        sort: "lastKnownName",
        focusNamespace: "account",
        focusKey: "shuffle-accounts",
      }),
    );
  }),
};

export const FailedIndexRefreshDropsCachedResults: Story = {
  play: storyPlay(function* (context) {
    const { menu } = yield* searchGlobally(context, "read timeout");
    yield* perform(() =>
      menu.findByRole("option", { name: /Read Timeout.*Mine site/u }),
    );
    // A denied refresh retains old cache data, but must remove its results.
    const queryClient = assertDefined(
      activeQueryClient,
      "Expected activeQueryClient to exist",
    );
    yield* perform(() =>
      queryClient.fetchQuery({
        queryKey: ["instance-info", "mine"],
        queryFn: () =>
          runStoryEffect(
            Effect.fail(
              new ConnectError("Access revoked", Code.PermissionDenied),
            ),
          ),
        staleTime: 0,
        retry: false,
      }),
    ).pipe(Effect.exit);
    yield* perform(() =>
      waitFor(() =>
        expect(
          menu.queryByRole("option", { name: /Read Timeout.*Mine site/u }),
        ).not.toBeInTheDocument(),
      ),
    );
    yield* perform(() => context.userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
  }),
};

export const ServerSettingsWithPermission: Story = {
  args: { serverAccess: true, initialPath: "/user" },
  play: storyPlay(function* (context) {
    yield* perform(() =>
      within(context.canvasElement).findByText("Projects page"),
    );
    yield* perform(() => context.userEvent.keyboard("{Control>}k{/Control}"));
    const dialog = yield* perform(() =>
      within(document.body).findByRole("dialog", {
        name: "Command menu",
      }),
    );
    const menu = within(dialog);
    yield* perform(() => expect(loadServerInfo).not.toHaveBeenCalled());
    const filters = menu.getByRole("group", { name: "Result type" });
    yield* perform(() =>
      context.userEvent.click(
        within(filters).getByRole("button", { name: "Settings" }),
      ),
    );
    const label = getSettingLabelText();
    yield* perform(() =>
      context.userEvent.type(
        menu.getByRole("combobox", { name: "Command menu" }),
        label,
      ),
    );
    const serverSettingOption = yield* perform(() =>
      menu.findByRole("option", {
        name: new RegExp(`^${label}.*SoulFire server.*Server settings`, "u"),
      }),
    );
    yield* perform(() => context.userEvent.click(serverSettingOption));
    yield* perform(() => closed());
    const control = yield* perform(() =>
      within(context.canvasElement).findByRole("textbox", {
        name: label,
      }),
    );
    yield* perform(() => waitFor(() => expect(control).toHaveFocus()));
    yield* perform(() => expect(loadServerInfo).toHaveBeenCalled());
    // Both readable projects joined the same index.
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledWith("farm"));
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledWith("mine"));
  }),
};

function getSettingLabelText() {
  const type = serverField.type;
  return type.case === "string" ? type.value.uiName : "";
}

export const ExplicitProjectScope: Story = {
  play: storyPlay(function* (context) {
    const opened = yield* openMenu(context);
    yield* browseMine(context, opened);
    yield* perform(() => context.userEvent.type(opened.input, "terminal"));
    // The farm terminal is outside the chosen project.
    yield* perform(() => opened.menu.findByText("No matching results"));
    yield* perform(() =>
      context.userEvent.click(
        opened.menu.getByRole("button", { name: "Search all projects" }),
      ),
    );
    yield* perform(() =>
      opened.menu.findByRole("button", {
        name: "Change search scope, current: All projects",
      }),
    );
    // Replace the query, whether or not the scope change kept it. A doubled
    // query fuzzy-matches the project name and splits it into highlights.
    yield* perform(() => context.userEvent.clear(opened.input));
    yield* perform(() => context.userEvent.type(opened.input, "terminal"));
    const terminal = yield* perform(() =>
      opened.menu.findByRole("option", {
        name: /Terminal.*Test farm/u,
      }),
    );
    yield* perform(() =>
      expect(
        within(terminal).getByText("Test farm", { exact: true }),
      ).toBeVisible(),
    );
    // The picker also offers the way back to every project.
    yield* perform(() =>
      context.userEvent.click(
        opened.menu.getByRole("button", {
          name: "Change search scope, current: All projects",
        }),
      ),
    );
    yield* perform(() =>
      opened.menu.findByRole("option", { name: "All projects" }),
    );
    yield* perform(() => context.userEvent.keyboard("{Escape}{Escape}"));
    yield* perform(() => closed());
  }),
};

export const BoundedIndexStopsOnClose: Story = {
  args: { manyProjects: true, slowProjects: true },
  play: storyPlay(function* (context) {
    const { menu } = yield* searchGlobally(context, "zzzz");
    const progress = yield* perform(() =>
      menu.findByText(
        /^Searching all projects \(\d+ of 21\)\. Results may be incomplete\.$/u,
      ),
    );
    yield* perform(() => expect(progress.closest("output")).not.toBeNull());
    yield* perform(() =>
      waitFor(() =>
        expect(loadProjectInfo.mock.calls.length).toBeGreaterThanOrEqual(3),
      ),
    );
    yield* perform(() => expect(projectRequests.max).toBeLessThanOrEqual(3));
    yield* perform(() =>
      expect(menu.getByText("No matching results yet")).toBeVisible(),
    );
    yield* perform(() => context.userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
    yield* perform(() =>
      waitFor(() => expect(abortedProjectInfo).toHaveBeenCalled()),
    );
    const started = loadProjectInfo.mock.calls.length;
    yield* Effect.sleep("400 millis");
    // Closing the menu stopped the queue, so no new project requests started.
    yield* perform(() =>
      expect(loadProjectInfo.mock.calls.length).toBe(started),
    );
    yield* perform(() => expect(started).toBeLessThan(21));
    yield* perform(() => expect(projectRequests.max).toBeLessThanOrEqual(3));
  }),
};

export const IndexFailureAndRetry: Story = {
  args: { projectFailure: true },
  play: storyPlay(function* (context) {
    const { menu, input } = yield* searchGlobally(context, "read timeout");
    const status = assertDefined(
      (yield* perform(() =>
        menu.findByText(
          "1 project could not be searched. Results are incomplete.",
        ),
      )).closest<HTMLElement>("output"),
      "Expected (await menu.findByText(1 project could not be searched. R... to exist",
    );
    yield* perform(() =>
      expect(
        menu.queryByRole("option", { name: /Read Timeout/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      context.userEvent.click(
        within(status).getByRole("button", { name: "Retry" }),
      ),
    );
    yield* perform(() =>
      menu.findByRole("option", { name: /Read Timeout.*Mine site/u }),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          menu.queryByText(/could not be searched/u),
        ).not.toBeInTheDocument(),
      ),
    );
    yield* perform(() => expect(loadProjectInfo).toHaveBeenCalledTimes(2));
    // The Retry button that held focus is gone. Typing still reaches the
    // search field.
    yield* perform(() => expect(input).toHaveFocus());
    yield* perform(() => context.userEvent.keyboard(" ms"));
    yield* perform(() => expect(input).toHaveValue("read timeout ms"));
    yield* perform(() => context.userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
  }),
};

export const HeaderSearchOnNarrowScreen: Story = {
  beforeEach: () =>
    runStoryEffect(
      Effect.gen(function* () {
        // Vitest's browser module throws when loaded in regular Storybook.
        if (import.meta.env.MODE !== "test") return undefined;
        const { page: browserPage } = yield* perform(
          () => import("vitest/browser"),
        );
        const original = { width: innerWidth, height: innerHeight };
        yield* perform(() => browserPage.viewport(320, 640));
        return () => browserPage.viewport(original.width, original.height);
      }),
    ),
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    yield* perform(() => canvas.findByText("Project overview"));
    const trigger = canvas.getByRole("button", {
      name: /^Search (Ctrl\+|⌘)K$/u,
    });
    const header = assertDefined(
      trigger.closest("header"),
      "Expected trigger.closest(header) to exist",
    );
    yield* perform(() => expect(trigger).toBeVisible());
    yield* perform(() =>
      expect(trigger.getBoundingClientRect().right).toBeLessThanOrEqual(
        innerWidth,
      ),
    );
    yield* perform(() =>
      expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth),
    );
    yield* perform(() => userEvent.click(trigger));
    const dialog = yield* perform(() =>
      within(document.body).findByRole("dialog", {
        name: "Command menu",
      }),
    );
    // The menu fades in, so wait until its controls are visible.
    yield* perform(() =>
      waitFor(() =>
        expect(
          within(dialog).getByRole("button", {
            name: "Change search scope, current: All projects",
          }),
        ).toBeVisible(),
      ),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => closed());
    yield* perform(() => waitFor(() => expect(trigger).toHaveFocus()));
  }),
};
