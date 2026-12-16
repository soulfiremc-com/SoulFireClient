import { TaggedError as TaggedFailure } from "effect/Schema";
import os from "node:os";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  type IpcMainInvokeEvent,
  Menu,
  nativeImage,
  nativeTheme,
  type NativeImage,
  net,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
  type WebContents,
} from "electron";
import Store from "electron-store";
import { getAppConfigDir, getAppLocalDataDir } from "./native/app-paths";
import { CastSessionManager } from "./cast/session-manager";
import { DEFAULT_SETTINGS, DisplaySettings } from "@soulfiremc/cast-protocol";
import {
  Cause,
  Config,
  Effect,
  Exit,
  Scope,
  Option,
  Path,
  Result,
  Schema,
} from "effect";
import { DiscordPresenceManager } from "./native/discord";
import {
  createIntegratedServerState,
  attemptMainProcessCall,
  killIntegratedServerEffect,
  runMainProcessEffect,
} from "./native/integrated-server-process";
import { PathAccess } from "./native/path-access";
import { resolveAppProtocolPath } from "./app-protocol";
import {
  CastConnectArgs,
  CastSettingsArgs,
  DiscordActivityArgs,
  NoArgs,
  PathResolveArgs,
  PovCaptureArgs,
  StringArg,
  ThemeArgs,
  WindowArgs,
} from "./ipc/args";
import { registerDialogIpc } from "./ipc/dialog";
import { createFsIpc } from "./ipc/fs";
import { createIpcRegistrar, IpcRequestError } from "./ipc/handle";
import { registerIntegratedServerIpc } from "./ipc/integrated-server";
import { registerProvidersIpc } from "./ipc/providers";
import { registerSecretsIpc } from "./ipc/secrets";
import { SecretStore } from "./native/secret-store";
import type { SavedApiKeyName } from "../src/lib/saved-api-key-names";
import { createQuitFlow } from "./quit-flow";
import {
  APP_PROTOCOL,
  APP_PROTOCOL_HOST,
  isAllowedRendererUrl as isRendererUrl,
  isSafeExternalUrl,
} from "./url-policy";
import { trayGuidForPlatform } from "./tray-args";
import {
  getReadyUpdateVersion,
  installUpdateNow,
  startUpdater,
} from "./updater";

const APP_ID = "com.soulfiremc.soulfire";
const DEFAULT_WINDOW_HEIGHT = 675;
const DEFAULT_WINDOW_WIDTH = 1200;
// Match --background in src/App.css so new and resized windows do not flash.
const DARK_WINDOW_BACKGROUND = "#090b0c";
const LIGHT_WINDOW_BACKGROUND = "#ffffff";
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_PROTOCOL,
    privileges: {
      corsEnabled: true,
      secure: true,
      standard: true,
      supportFetchAPI: true,
    },
  },
]);

interface StoredWindowState {
  height: number;
  isMaximized: boolean;
  width: number;
  x?: number | undefined;
  y?: number | undefined;
}

type StoredThemeSource = "dark" | "light" | "system";

const windowStateStore = new Store<{
  themeSource: StoredThemeSource;
  window: StoredWindowState;
}>({
  defaults: {
    themeSource: "system",
    window: {
      height: DEFAULT_WINDOW_HEIGHT,
      isMaximized: false,
      width: DEFAULT_WINDOW_WIDTH,
    },
  },
  name: "window-state",
});

const castSettingsStore = new Store<{ display: DisplaySettings }>({
  name: "cast-display",
  defaults: { display: DEFAULT_SETTINGS },
});

// Provider API keys, encrypted with the operating system keyring.
const providerKeysStore = new Store<{
  keys: Partial<Record<SavedApiKeyName, string>>;
}>({
  name: "provider-keys",
  defaults: { keys: {} },
});
const secretStore = new SecretStore(
  {
    // Linux falls back to a hardcoded password without a keyring. That is no
    // better than plain text, so the renderer keeps its own storage instead.
    available: () => safeStorage.isAsyncEncryptionAvailable(),
    secureBackend: () =>
      process.platform !== "linux" ||
      safeStorage.getSelectedStorageBackend() !== "basic_text",
    encrypt: (plainText) => safeStorage.encryptStringAsync(plainText),
    decrypt: (encrypted) => safeStorage.decryptStringAsync(encrypted),
  },
  {
    get: (name) => providerKeysStore.get("keys")[name],
    set: (name, value) => {
      providerKeysStore.set("keys", {
        ...providerKeysStore.get("keys"),
        [name]: value,
      });
    },
    delete: (name) => {
      const { [name]: _removed, ...keys } = providerKeysStore.get("keys");
      providerKeysStore.set("keys", keys);
    },
  },
);

/** The main window failed to load the renderer. */
class MainWindowLoadError extends TaggedFailure<
  MainWindowLoadError,
  { readonly brand: unique symbol }
>()("MainWindowLoadError", {
  cause: Schema.Unknown,
}) {}

/** Logs any failure or defect of `effect` instead of failing. */
function logFailure(message: string) {
  return <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<void, never, R> =>
    effect.pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logError(message),
      ),
    );
}

const integratedServerState = createIntegratedServerState();
const stopIntegratedServer = killIntegratedServerEffect(
  integratedServerState,
).pipe(logFailure("Could not stop the integrated server"));
const discordPresence = new DiscordPresenceManager();
const castManager = new CastSessionManager((state) => {
  sendToMainWindow("cast:state", state);
});

// Packaged builds ignore this variable. Otherwise anyone who can set the
// environment could load a remote page with the desktop API.
const devServerUrlConfig = Config.option(Config.URL("VITE_DEV_SERVER_URL"));
// Read at the start of bootstrap, before any window or handler uses it.
let devServerUrl: URL | null = null;
const hasSingleInstanceLock =
  !app.isPackaged || app.requestSingleInstanceLock();

let mainWindow: BrowserWindow | null = null;
const povWindows = new Map<number, BrowserWindow>();
const povInputOwners = new Map<
  number,
  { owner: BrowserWindow; target?: "pov" | undefined }
>();
// Thread dumps are the only files the renderer may open with the shell.
const openableFiles = new Set<string>();
// Keeps a reference so the tray icon is not garbage collected.
let tray: Tray | null = null;
let appStarted = false;
const quitFlow = createQuitFlow({
  getWindow: () => mainWindow,
  // Wait for Java too, so a server that ignores the stop request is still
  // forced to stop before the app exits.
  cleanup: Effect.all(
    [
      castManager.dispose.pipe(logFailure("Could not finish Cast cleanup")),
      stopIntegratedServer.pipe(
        Effect.ensuring(
          integratedServerState.scope.pipe(
            Effect.flatMap((scope) => Scope.close(scope, Exit.void)),
          ),
        ),
      ),
    ],
    { concurrency: "unbounded", discard: true },
  ),
  quit: () => {
    app.quit();
  },
});

if (hasSingleInstanceLock) {
  app.on("second-instance", () => {
    focusMainWindow();
  });
} else {
  app.quit();
}

function preloadPath(path: Path.Path): string {
  return path.join(app.getAppPath(), "dist-electron", "preload.mjs");
}

function rendererEntryUrl(): string {
  return devServerUrl?.toString() ?? `${APP_PROTOCOL}://${APP_PROTOCOL_HOST}/`;
}

function resolveAssetPath(path: Path.Path, relativePath: string): string {
  const basePath = app.isPackaged ? app.getAppPath() : process.cwd();
  return path.join(basePath, relativePath);
}

class IconLoadError extends TaggedFailure<
  IconLoadError,
  { readonly brand: unique symbol }
>()("IconLoadError", { message: Schema.String }) {}

const loadNativeImage = (assetPath: string) =>
  Effect.sync(() => nativeImage.createFromPath(assetPath)).pipe(
    Effect.filterOrFail(
      (image) => !image.isEmpty(),
      () =>
        IconLoadError.make({
          message: `Failed to load icon asset: ${assetPath}`,
        }),
    ),
  );

function appIconPath(path: Path.Path): string {
  return resolveAssetPath(
    path,
    process.platform === "win32"
      ? "build/icons/icon.ico"
      : "build/icons/icon.png",
  );
}

function trayIconPath(path: Path.Path): string {
  return process.platform === "darwin"
    ? resolveAssetPath(path, "build/icons/trayTemplate.png")
    : appIconPath(path);
}

interface WindowIcon {
  icon?: string | NativeImage;
}

const windowIconOptions = (
  path: Path.Path,
): Effect.Effect<WindowIcon, IconLoadError> => {
  if (process.platform === "darwin") return Effect.succeed({});
  if (process.platform === "win32")
    return Effect.succeed({ icon: appIconPath(path) });
  return loadNativeImage(appIconPath(path)).pipe(
    Effect.map((icon) => ({ icon })),
  );
};

function sendToMainWindow(channel: string, payload?: unknown): void {
  if (mainWindow === null || mainWindow.webContents.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send(channel, payload);
}

// Installers start as soon as electron-updater is told to install. Close the
// window and stop Java first, so a "Stay" answer to the unsaved changes prompt
// cancels the update restart too.
function restartToUpdate(): void {
  quitFlow.quitWith(() => {
    if (!installUpdateNow()) app.quit();
  });
}

function focusMainWindow(): void {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    // The app is stopping Java before it exits. A new window would close
    // again when cleanup finishes.
    if (quitFlow.isQuitting()) return;
    // On macOS the app keeps running after its window closes. Reopen it for
    // the tray, the Dock, and deep links.
    if (appStarted) {
      void runMainProcessEffect(
        createMainWindow().pipe(
          logFailure("Could not reopen the SoulFire window"),
        ),
      );
    }
    return;
  }

  mainWindow.show();
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

function isAllowedRendererUrl(target: string): boolean {
  return isRendererUrl(target, devServerUrl);
}

function validateIpcSender(event: IpcMainInvokeEvent) {
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  const senderFrame = event.senderFrame;
  const senderUrl = senderFrame?.url || event.sender.getURL();
  const isMainFrame =
    senderFrame !== null &&
    senderFrame.routingId === event.sender.mainFrame.routingId;

  if (
    senderWindow === null ||
    senderWindow !== mainWindow ||
    !isMainFrame ||
    !isAllowedRendererUrl(senderUrl)
  ) {
    return Result.fail(
      IpcRequestError.make({
        message: `Blocked IPC from untrusted sender: ${senderUrl}`,
      }),
    );
  }

  return Result.succeed(senderWindow);
}

const serveAppProtocol = Effect.fn("serveAppProtocol")(function* (
  request: Request,
) {
  const path = yield* Path.Path;
  const filePath = yield* resolveAppProtocolPath(
    request.url,
    path.join(app.getAppPath(), "dist"),
  );
  if (filePath === null) {
    return new Response("Not found", { status: 404 });
  }

  return yield* Effect.promise(() =>
    net.fetch(pathToFileURL(filePath).toString()),
  );
});

function registerAppProtocol(): void {
  protocol.handle(APP_PROTOCOL, (request) =>
    runMainProcessEffect(serveAppProtocol(request)),
  );
}

// Escape is reserved only while the focused window owns POV capture. Chromium
// handles pointer-lock Escape before DOM input, so intercept it at the native layer.
function updatePovEscapeShortcut(): void {
  globalShortcut.unregister("Escape");
  const focused = BrowserWindow.getFocusedWindow();
  if (!focused) return;
  const capture = povInputOwners.get(focused.webContents.id);
  if (!capture) return;
  globalShortcut.register("Escape", () => {
    if (
      focused.isDestroyed() ||
      !focused.isFocused() ||
      capture.owner.isDestroyed()
    )
      return;
    for (const action of [1, 0])
      capture.owner.webContents.send("pov:escape", {
        target: capture.target,
        action,
        modifiers: 0,
      });
  });
}

// Permissions the app uses: clipboard import and copy, POV pointer, keyboard
// and fullscreen capture, and connections to local and LAN SoulFire servers.
const ALLOWED_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "keyboardLock",
  "local-network",
  "local-network-access",
  "loopback-network",
  "pointerLock",
]);

function isTrustedContents(contents: WebContents | null): boolean {
  if (contents === null || mainWindow === null || mainWindow.isDestroyed()) {
    return false;
  }
  if (contents === mainWindow.webContents) {
    return isAllowedRendererUrl(contents.getURL());
  }
  // POV popups load about:blank and are scripted by the main window.
  return [...povWindows.values()].some(
    (window) => !window.isDestroyed() && window.webContents === contents,
  );
}

function registerPermissionHandlers(): void {
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback) => {
      callback(
        ALLOWED_PERMISSIONS.has(permission) && isTrustedContents(contents),
      );
    },
  );
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission) =>
      ALLOWED_PERMISSIONS.has(permission) && isTrustedContents(contents),
  );
}

function registerSecurityHandlers(
  iconOptions: WindowIcon,
  fsIpc: ReturnType<typeof createFsIpc>,
): void {
  registerPermissionHandlers();
  app.on("browser-window-focus", updatePovEscapeShortcut);
  app.on("browser-window-blur", (_event, window) => {
    globalShortcut.unregister("Escape");
    const capture = povInputOwners.get(window.webContents.id);
    // Window managers can briefly blur a window while it enters fullscreen.
    // Drop the shortcut immediately; release gameplay if focus stays elsewhere.
    const releaseIfStillBlurred = Effect.sync(() => {
      if (
        window.isDestroyed() ||
        window.isFocused() ||
        !capture ||
        povInputOwners.get(window.webContents.id) !== capture
      )
        return;
      povInputOwners.delete(window.webContents.id);
      if (!capture.owner.isDestroyed())
        capture.owner.webContents.send("pov:released", capture.target);
    });
    void runMainProcessEffect(
      Effect.sleep("100 millis").pipe(Effect.andThen(releaseIfStillBlurred)),
    );
  });
  app.on("web-contents-created", (_event, contents) => {
    contents.on("destroyed", () => {
      povInputOwners.delete(contents.id);
      updatePovEscapeShortcut();
    });
    contents.on(
      "did-start-navigation",
      (_navigationEvent, _url, inPlace, mainFrame) => {
        if (mainFrame && !inPlace) {
          povInputOwners.delete(contents.id);
          updatePovEscapeShortcut();
          // A reload drops the page's watch subscriptions with it.
          fsIpc.cleanupForContents(contents.id);
        }
      },
    );
    contents.on("will-attach-webview", (event) => {
      event.preventDefault();
    });

    contents.on("will-navigate", (event, navigationUrl) => {
      if (!isAllowedRendererUrl(navigationUrl)) {
        event.preventDefault();
        // Plain links without target="_blank" should still open in the browser.
        if (isSafeExternalUrl(navigationUrl)) {
          void shell.openExternal(navigationUrl);
        }
      }
    });

    contents.on("context-menu", (_menuEvent, params) => {
      showEditContextMenu(contents, params);
    });

    contents.setWindowOpenHandler(({ url, frameName }) => {
      if (
        url === "about:blank" &&
        frameName === "soulfire-pov" &&
        isAllowedRendererUrl(contents.getURL())
      ) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            frame: false,
            backgroundColor: windowBackgroundColor(),
            ...iconOptions,
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
            },
          },
        };
      }
      if (isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }

      return { action: "deny" };
    });

    contents.on("did-create-window", (child, details) => {
      if (details.frameName !== "soulfire-pov" || details.url !== "about:blank")
        return;
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- Electron passes the created BrowserWindow to this event.
      povWindows.set(contents.id, child);
      const closeChild = () => {
        if (!child.isDestroyed()) child.close();
      };
      child.on("closed", () => {
        if (povWindows.get(contents.id) === child)
          povWindows.delete(contents.id);
        contents.removeListener("destroyed", closeChild);
      });
      child.on("resize", () => {
        if (!contents.isDestroyed()) contents.send("window:pov-resized");
      });
      contents.once("destroyed", closeChild);
    });

    contents.on("destroyed", () => {
      fsIpc.cleanupForContents(contents.id);
    });
  });
}

function showEditContextMenu(
  contents: Electron.WebContents,
  params: Electron.ContextMenuParams,
): void {
  const { editFlags, isEditable, linkURL, selectionText } = params;
  // In-app links use the app protocol and are not offered here.
  const linkItems: Electron.MenuItemConstructorOptions[] =
    linkURL !== "" && isSafeExternalUrl(linkURL)
      ? [
          {
            label: "Open link",
            click: () => {
              void shell.openExternal(linkURL);
            },
          },
          {
            label: "Copy link address",
            click: () => {
              void runMainProcessEffect(
                Effect.promise(() => clipboard.writeText(linkURL)).pipe(
                  logFailure("Could not copy the link"),
                ),
              );
            },
          },
        ]
      : [];
  const editItems: Electron.MenuItemConstructorOptions[] = isEditable
    ? [
        { role: "undo", enabled: editFlags.canUndo },
        { role: "redo", enabled: editFlags.canRedo },
        { type: "separator" },
        { role: "cut", enabled: editFlags.canCut },
        { role: "copy", enabled: editFlags.canCopy },
        { role: "paste", enabled: editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll", enabled: editFlags.canSelectAll },
      ]
    : selectionText.trim().length > 0
      ? [{ role: "copy", enabled: editFlags.canCopy }]
      : [];
  const template = [
    ...linkItems,
    ...(linkItems.length > 0 && editItems.length > 0
      ? [{ type: "separator" } as const]
      : []),
    ...editItems,
  ];
  if (template.length === 0) return;

  const window = BrowserWindow.fromWebContents(contents);
  Menu.buildFromTemplate(template).popup(window ? { window } : undefined);
}

function windowBackgroundColor(): string {
  return nativeTheme.shouldUseDarkColors
    ? DARK_WINDOW_BACKGROUND
    : LIGHT_WINDOW_BACKGROUND;
}

function updateWindowBackgrounds(): void {
  const color = windowBackgroundColor();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.setBackgroundColor(color);
  }
}

/** Opens the main window and loads the renderer into it. */
const createMainWindow = Effect.fn("createMainWindow")(function* () {
  const path = yield* Path.Path;
  const iconOptions = yield* windowIconOptions(path);
  const window = openMainWindow(path, iconOptions);
  yield* loadRenderer(window);
  return window;
});

const loadRenderer = (window: BrowserWindow) =>
  Effect.tryPromise({
    try: () => window.loadURL(rendererEntryUrl()),
    catch: (cause) => MainWindowLoadError.make({ cause }),
  });

function openMainWindow(
  path: Path.Path,
  iconOptions: WindowIcon,
): BrowserWindow {
  const state = app.isPackaged
    ? loadStoredWindowState()
    : {
        height: DEFAULT_WINDOW_HEIGHT,
        isMaximized: false,
        width: DEFAULT_WINDOW_WIDTH,
      };
  const position = visibleWindowPosition(state);

  const window = new BrowserWindow({
    backgroundColor: windowBackgroundColor(),
    center: position === null,
    frame: false,
    height: state.height,
    ...iconOptions,
    minHeight: 500,
    minWidth: 940,
    show: false,
    title: "SoulFire",
    webPreferences: {
      contextIsolation: true,
      preload: preloadPath(path),
      sandbox: true,
    },
    width: state.width,
    ...position,
  });
  mainWindow = window;

  if (state.isMaximized) {
    window.maximize();
  }

  window.once("ready-to-show", () => {
    window.show();
  });
  // The script editor blocks unloading while it has unsaved changes. Ask here,
  // because Electron otherwise refuses the close without telling the user.
  window.webContents.on("will-prevent-unload", (event) => {
    // A tray quit can arrive while the window is hidden or minimized. Show it,
    // so the modal prompt is visible.
    if (window.isMinimized()) window.restore();
    window.show();
    const response = dialog.showMessageBoxSync(window, {
      buttons: ["Leave", "Stay"],
      cancelId: 1,
      defaultId: 1,
      detail: "Your changes are not saved. If you leave now, they are lost.",
      message: "Leave without saving?",
      title: "Unsaved changes",
      type: "warning",
    });
    if (response === 0) {
      event.preventDefault();
    } else {
      quitFlow.closeCancelled();
    }
  });
  // Stop the server only after the close is confirmed. The "close" event
  // fires before the renderer can cancel it.
  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
    void runMainProcessEffect(stopIntegratedServer);
    quitFlow.windowClosed();
  });

  // Moving or resizing fires many events. Write the state once the window
  // settles, and on close so the last change is not lost.
  let saveTimer: NodeJS.Timeout | undefined;
  const scheduleSave = () => {
    clearTimeout(saveTimer);
    // oxlint-disable-next-line effecttsgo/global-timers -- Electron emits move and resize synchronously, and the close handler must cancel this timer synchronously before its final save.
    saveTimer = setTimeout(() => {
      persistWindowState(window);
    }, 500);
  };
  window.on("close", () => {
    clearTimeout(saveTimer);
    persistWindowState(window);
  });
  window.on("resize", () => {
    sendToMainWindow("window:resized");
    scheduleSave();
  });
  window.on("move", scheduleSave);
  window.on("maximize", scheduleSave);
  window.on("unmaximize", scheduleSave);

  return window;
}

function loadStoredWindowState(): StoredWindowState {
  const state = windowStateStore.get("window");
  return {
    height:
      typeof state.height === "number" && state.height >= 500
        ? state.height
        : DEFAULT_WINDOW_HEIGHT,
    isMaximized: state.isMaximized,
    width:
      typeof state.width === "number" && state.width >= 940
        ? state.width
        : DEFAULT_WINDOW_WIDTH,
    x: typeof state.x === "number" ? state.x : undefined,
    y: typeof state.y === "number" ? state.y : undefined,
  };
}

// Restore the saved position only while enough of the title bar is on a
// connected display. A monitor may have been removed since the last run.
function visibleWindowPosition(
  state: StoredWindowState,
): { x: number; y: number } | null {
  const { x, y } = state;
  if (x === undefined || y === undefined) return null;

  const minVisible = 100;
  const isVisible = screen.getAllDisplays().some(({ workArea }) => {
    const visibleWidth =
      Math.min(x + state.width, workArea.x + workArea.width) -
      Math.max(x, workArea.x);
    return (
      visibleWidth >= minVisible &&
      y >= workArea.y &&
      y < workArea.y + workArea.height - minVisible / 2
    );
  });

  return isVisible ? { x, y } : null;
}

function persistWindowState(window: BrowserWindow): void {
  if (!app.isPackaged || window.isDestroyed()) {
    return;
  }

  // Keep the restored bounds while maximized, minimized, or fullscreen so
  // unmaximizing on the next launch returns to the previous size and place.
  const isMaximized = window.isMaximized();
  if (window.isMinimized() || window.isFullScreen()) return;
  const current = windowStateStore.get("window");
  const bounds = isMaximized ? current : window.getBounds();
  windowStateStore.set("window", {
    height: bounds.height,
    isMaximized,
    width: bounds.width,
    x: bounds.x,
    y: bounds.y,
  });
}

const createAppTray = Effect.fn("createAppTray")(function* (path: Path.Path) {
  const iconPath = trayIconPath(path);
  const image =
    process.platform === "win32" ? iconPath : yield* loadNativeImage(iconPath);
  if (process.platform === "darwin" && typeof image !== "string") {
    image.setTemplateImage(true);
  }
  const trayGuid = trayGuidForPlatform(process.platform);
  tray = trayGuid === null ? new Tray(image) : new Tray(image, trayGuid);
  tray.setToolTip("SoulFire");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        click: () => {
          focusMainWindow();
        },
        label: "Open SoulFire",
      },
      {
        click: () => {
          app.quit();
        },
        label: "Quit SoulFire",
      },
    ]),
  );
  tray.on("click", () => {
    focusMainWindow();
  });
});

// The target comes from the renderer and is decoded before this runs.
function windowTarget(
  sender: BrowserWindow,
  target: "pov" | undefined,
): Result.Result<BrowserWindow, IpcRequestError> {
  if (target === undefined) return Result.succeed(sender);
  const popup = povWindows.get(sender.webContents.id);
  if (!popup || popup.isDestroyed())
    return Result.fail(
      IpcRequestError.make({ message: "POV window is closed" }),
    );
  return Result.succeed(popup);
}

function registerIpcHandlers(
  path: Path.Path,
  pathAccess: PathAccess,
  fsIpc: ReturnType<typeof createFsIpc>,
): void {
  const handleIpc = createIpcRegistrar(validateIpcSender);

  registerProvidersIpc(handleIpc, (input, init) => net.fetch(input, init));

  handleIpc("pov:set-captured", PovCaptureArgs, (owner, captured, target) => {
    if (captured) {
      const window = windowTarget(owner, target);
      if (Result.isFailure(window))
        return Effect.fail(window.failure).pipe(runMainProcessEffect);
      povInputOwners.set(window.success.webContents.id, { owner, target });
    } else {
      for (const [id, capture] of povInputOwners) {
        if (capture.owner === owner && capture.target === target)
          povInputOwners.delete(id);
      }
    }
    // Native shortcut registration is optional. Some compositors cannot reserve
    // bare Escape; pointer capture must still work with Chromium's fallback.
    updatePovEscapeShortcut();
    return undefined;
  });

  handleIpc("app:quit", NoArgs, () => {
    app.quit();
  });
  handleIpc("app:set-theme", ThemeArgs, (_window, theme) => {
    // oxlint-disable-next-line unicorn/prefer-default-parameters -- theme is null for "follow the system", which a default parameter would not replace
    const themeSource = theme ?? "system";
    nativeTheme.themeSource = themeSource;
    // Remember the choice so the next launch creates windows with the right
    // background before the renderer loads.
    windowStateStore.set("themeSource", themeSource);
  });

  handleIpc("updates:get-ready", NoArgs, () => getReadyUpdateVersion());
  handleIpc("updates:install-now", NoArgs, () => {
    restartToUpdate();
  });

  handleIpc("cast:connect", CastConnectArgs, (_window, options) =>
    castManager.connect(
      options.device,
      options.source,
      options.relaunch === true,
    ),
  );
  handleIpc("cast:discover", NoArgs, () => {
    castManager.discover();
  });
  handleIpc("cast:get-state", NoArgs, () => castManager.getState());
  handleIpc("cast:stop", StringArg, (_window, id) => castManager.stop(id));
  handleIpc("cast:stop-all", NoArgs, () => castManager.stopAll());
  handleIpc("cast:settings", CastSettingsArgs, (_window, settings) => {
    castSettingsStore.set("display", settings);
    castManager.setSettings(settings);
  });

  handleIpc(
    "discord:update-activity",
    DiscordActivityArgs,
    (_window, state, details) =>
      runMainProcessEffect(discordPresence.update(state, details)),
  );

  registerDialogIpc(handleIpc, pathAccess);
  registerSecretsIpc(handleIpc, secretStore);
  fsIpc.register(handleIpc);
  registerIntegratedServerIpc(handleIpc, {
    app,
    state: integratedServerState,
    pathAccess,
    allowOpenFile: (filePath) => {
      openableFiles.add(path.resolve(filePath));
    },
  });

  handleIpc("path:app-config-dir", NoArgs, () => getAppConfigDir(path, app));
  handleIpc("path:app-local-data-dir", NoArgs, () =>
    getAppLocalDataDir(path, app),
  );
  handleIpc("path:download-dir", NoArgs, () => app.getPath("downloads"));
  handleIpc("path:resolve", PathResolveArgs, (_window, ...pathsToResolve) =>
    path.resolve(...pathsToResolve),
  );

  handleIpc("shell:open-external", StringArg, (_window, target) => {
    if (!isSafeExternalUrl(target)) {
      return Effect.fail(
        IpcRequestError.make({ message: `Blocked external URL: ${target}` }),
      ).pipe(runMainProcessEffect);
    }
    return shell.openExternal(target);
  });
  handleIpc("shell:open-path", StringArg, (_window, target) => {
    const resolved = path.resolve(target);
    const openableDirectories = [
      getAppConfigDir(path, app),
      getAppLocalDataDir(path, app),
    ];
    if (
      !openableFiles.has(resolved) &&
      !openableDirectories.some(
        (directory) => path.resolve(directory) === resolved,
      )
    ) {
      return Effect.fail(
        IpcRequestError.make({
          message: `Blocked opening path: ${resolved}`,
        }),
      ).pipe(runMainProcessEffect);
    }
    return shell.openPath(resolved);
  });

  handleIpc("system:get-info", NoArgs, () => ({
    appVersion: app.getVersion(),
    os: {
      arch: process.arch,
      locale: app.getLocale(),
      platform: process.platform,
      type: mapPlatformToType(process.platform),
      version: os.release(),
    },
  }));

  const handleWindow = (
    channel: string,
    action: (window: BrowserWindow) => unknown,
  ) => {
    handleIpc(channel, WindowArgs, (sender, target) => {
      const window = windowTarget(sender, target);
      if (Result.isFailure(window))
        return Effect.fail(window.failure).pipe(runMainProcessEffect);
      return action(window.success);
    });
  };
  handleWindow("window:close", (window) => {
    window.close();
  });
  handleWindow("window:is-maximized", (window) => window.isMaximized());
  handleWindow("window:maximize", (window) => {
    window.maximize();
  });
  handleWindow("window:minimize", (window) => {
    window.minimize();
  });
  handleWindow("window:unmaximize", (window) => {
    window.unmaximize();
  });
}

function restoreThemeSource(): void {
  const stored = windowStateStore.get("themeSource");
  nativeTheme.themeSource =
    stored === "dark" || stored === "light" ? stored : "system";
}

function mapPlatformToType(platformName: string): string {
  switch (platformName) {
    case "darwin": {
      return "macos";
    }
    case "win32": {
      return "windows";
    }
    case "linux": {
      return "linux";
    }
    default: {
      return platformName;
    }
  }
}

const bootstrap = Effect.fn("bootstrap")(function* () {
  if (!app.isPackaged) {
    const configuredUrl = yield* devServerUrlConfig;
    devServerUrl = Option.getOrNull(configuredUrl);
  }
  const path = yield* Path.Path;
  // The renderer may use the profile directory and files the user picked in a
  // native dialog.
  const pathAccess = new PathAccess(path, () => [getAppConfigDir(path, app)]);
  const fsIpc = createFsIpc(pathAccess, sendToMainWindow);
  app.setAppUserModelId(APP_ID);
  if (process.platform === "darwin" && app.dock) {
    const dockIcon = yield* loadNativeImage(appIconPath(path));
    app.dock.setIcon(dockIcon);
  }
  // Electron asks for popup options synchronously, so load the image before registering the handler.
  const iconOptions = yield* windowIconOptions(path);
  restoreThemeSource();
  nativeTheme.on("updated", updateWindowBackgrounds);
  registerSecurityHandlers(iconOptions, fsIpc);
  registerIpcHandlers(path, pathAccess, fsIpc);
  castManager.setSettings(
    Schema.decodeOption(DisplaySettings)(castSettingsStore.get("display")).pipe(
      Option.getOrElse(() => DEFAULT_SETTINGS),
    ),
  );
  registerAppProtocol();

  // Tray, menu, renderer, and updater quits all close the window first, so
  // unsaved script changes get the same prompt as closing the window.
  app.on("before-quit", (event) => {
    if (quitFlow.beforeQuit()) event.preventDefault();
  });

  const firstWindow = openMainWindow(path, iconOptions);
  appStarted = true;
  yield* loadRenderer(firstWindow);
  yield* createAppTray(path);
  const lifetime = yield* integratedServerState.scope;
  yield* startUpdater(
    () => mainWindow,
    (version) => {
      sendToMainWindow("updates:ready", version);
    },
    restartToUpdate,
    lifetime,
  );

  app.on("activate", () => {
    focusMainWindow();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
});

if (hasSingleInstanceLock) {
  void runMainProcessEffect(
    attemptMainProcessCall(() => app.whenReady()).pipe(
      Effect.andThen(bootstrap()),
    ),
  );
}
