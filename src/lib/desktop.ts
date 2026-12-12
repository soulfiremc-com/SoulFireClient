import type {
  CastDevice,
  CastSource,
  CastState,
  DisplaySettings,
} from "@soulfiremc/cast-protocol";
import type {
  DesktopCustomSoulFireServerJar,
  DesktopFsEntry,
  DesktopFsWatchEvent,
  DesktopFsWatchOptions,
  DesktopIntegratedServerCredentials,
  DesktopIntegratedServerDiagnosticsUpdate,
  DesktopIntegratedServerJarSource,
  DesktopMkdirOptions,
  DesktopOpenDialogOptions,
  DesktopPovEscape,
  DesktopSaveDialogOptions,
  DesktopSystemInfo,
  DesktopTheme,
  SoulFireDesktopApi,
} from "@/lib/desktop-api";

declare global {
  var soulfireElectron: SoulFireDesktopApi | undefined;
}

function getDesktopRuntime(): SoulFireDesktopApi | null {
  return globalThis.soulfireElectron ?? null;
}

function requireDesktopRuntime(): SoulFireDesktopApi {
  const runtime = getDesktopRuntime();
  if (runtime === null) {
    throw new Error("Electron desktop runtime is not available");
  }

  return runtime;
}

/**
 * A desktop build can run this page with an older preload script that has no
 * update bridge. That build cannot announce updates, so report none.
 */
function updatesBridge(): SoulFireDesktopApi["updates"] | undefined {
  return requireDesktopRuntime().updates;
}

/** Older preload scripts have no secrets bridge. Their keys stay in localStorage. */
function secretsBridge(): SoulFireDesktopApi["secrets"] | undefined {
  return getDesktopRuntime()?.secrets;
}

function windowApi(target?: "pov") {
  return {
    close: () => requireDesktopRuntime().window.close(target),
    isMaximized: () => requireDesktopRuntime().window.isMaximized(target),
    maximize: () => requireDesktopRuntime().window.maximize(target),
    minimize: () => requireDesktopRuntime().window.minimize(target),
    unmaximize: () => requireDesktopRuntime().window.unmaximize(target),
    onResized: (callback: () => void) =>
      requireDesktopRuntime().window.onResized(callback, target),
  };
}

export const desktop = {
  providers: {
    request: (
      request: Parameters<SoulFireDesktopApi["providers"]["request"]>[0],
    ) => requireDesktopRuntime().providers.request(request),
  },
  secrets: secretsBridge,
  pov: {
    onReleased: (callback: (target?: "pov") => void) =>
      requireDesktopRuntime().pov.onReleased(callback),
    setCaptured: (captured: boolean, target?: "pov") =>
      requireDesktopRuntime().pov.setCaptured(captured, target),
    onEscape: (callback: (event: DesktopPovEscape) => void) =>
      requireDesktopRuntime().pov.onEscape(callback),
  },
  available(): boolean {
    return getDesktopRuntime() !== null;
  },
  updates: {
    async getReady(): Promise<string | null> {
      return (await updatesBridge()?.getReady()) ?? null;
    },
    async onReady(callback: (version: string) => void): Promise<() => void> {
      return (await updatesBridge()?.onReady(callback)) ?? (() => {});
    },
    async installNow(): Promise<void> {
      await requireDesktopRuntime().updates.installNow();
    },
  },
  app: {
    async quit(): Promise<void> {
      await requireDesktopRuntime().app.quit();
    },
    async setTheme(theme: DesktopTheme): Promise<void> {
      await requireDesktopRuntime().app.setTheme(theme);
    },
  },
  cast: {
    connect: (device: CastDevice, source: CastSource, relaunch = false) =>
      requireDesktopRuntime().cast.connect(device, source, relaunch),
    discover: () => requireDesktopRuntime().cast.discover(),
    getState: () => requireDesktopRuntime().cast.getState(),
    stop: (id: string) => requireDesktopRuntime().cast.stop(id),
    stopAll: () => requireDesktopRuntime().cast.stopAll(),
    setSettings: (settings: DisplaySettings) =>
      requireDesktopRuntime().cast.setSettings(settings),
    onState: (callback: (state: CastState) => void) =>
      requireDesktopRuntime().cast.onState(callback),
  },
  dialog: {
    async open(options: DesktopOpenDialogOptions) {
      return requireDesktopRuntime().dialog.open(options);
    },
    async save(options: DesktopSaveDialogOptions) {
      return requireDesktopRuntime().dialog.save(options);
    },
  },
  discord: {
    async updateActivity(
      state: string,
      details?: string | null,
    ): Promise<void> {
      await requireDesktopRuntime().discord.updateActivity(state, details);
    },
  },
  fs: {
    async mkdir(dirPath: string, options?: DesktopMkdirOptions): Promise<void> {
      await requireDesktopRuntime().fs.mkdir(dirPath, options);
    },
    async readDir(dirPath: string): Promise<DesktopFsEntry[]> {
      return requireDesktopRuntime().fs.readDir(dirPath);
    },
    async readTextFile(filePath: string): Promise<string> {
      return requireDesktopRuntime().fs.readTextFile(filePath);
    },
    async watch(
      watchPath: string,
      callback: (event: DesktopFsWatchEvent) => void,
      options?: DesktopFsWatchOptions,
    ): Promise<() => void> {
      return requireDesktopRuntime().fs.watch(watchPath, callback, options);
    },
    async writeTextFile(filePath: string, contents: string): Promise<void> {
      await requireDesktopRuntime().fs.writeTextFile(filePath, contents);
    },
  },
  integratedServer: {
    async getDiagnostics(
      afterLogId?: number,
    ): Promise<DesktopIntegratedServerDiagnosticsUpdate> {
      return requireDesktopRuntime().integratedServer.getDiagnostics(
        afterLogId,
      );
    },
    async openDataDirectory(): Promise<void> {
      await requireDesktopRuntime().integratedServer.openDataDirectory();
    },
    async selectJcmd(): Promise<string | null> {
      return requireDesktopRuntime().integratedServer.selectJcmd();
    },
    async captureThreadDump(): Promise<string> {
      return requireDesktopRuntime().integratedServer.captureThreadDump();
    },
    async getVersion(): Promise<string> {
      return requireDesktopRuntime().integratedServer.getVersion();
    },
    async importCustomJar(
      sourcePath: string,
    ): Promise<DesktopCustomSoulFireServerJar> {
      return requireDesktopRuntime().integratedServer.importCustomJar(
        sourcePath,
      );
    },
    async kill(): Promise<void> {
      await requireDesktopRuntime().integratedServer.kill();
    },
    async listCustomJars(): Promise<DesktopCustomSoulFireServerJar[]> {
      return requireDesktopRuntime().integratedServer.listCustomJars();
    },
    async removeCustomJar(jarId: string): Promise<void> {
      await requireDesktopRuntime().integratedServer.removeCustomJar(jarId);
    },
    async resetData(): Promise<void> {
      await requireDesktopRuntime().integratedServer.resetData();
    },
    async run(options: {
      forceSoftwareRendering?: boolean;
      jarSource?: DesktopIntegratedServerJarSource;
      jvmArgs: string[];
    }): Promise<DesktopIntegratedServerCredentials | null> {
      return requireDesktopRuntime().integratedServer.run(options);
    },
  },
  path: {
    async appConfigDir(): Promise<string> {
      return requireDesktopRuntime().path.appConfigDir();
    },
    async appLocalDataDir(): Promise<string> {
      return requireDesktopRuntime().path.appLocalDataDir();
    },
    async downloadDir(): Promise<string> {
      return requireDesktopRuntime().path.downloadDir();
    },
    async resolve(...paths: string[]): Promise<string> {
      return requireDesktopRuntime().path.resolve(...paths);
    },
  },
  shell: {
    async openExternal(target: string): Promise<void> {
      await requireDesktopRuntime().shell.openExternal(target);
    },
    async openPath(target: string): Promise<string> {
      return requireDesktopRuntime().shell.openPath(target);
    },
  },
  system: {
    async getInfo(): Promise<DesktopSystemInfo> {
      return requireDesktopRuntime().system.getInfo();
    },
  },
  window: windowApi(),
  povWindow: windowApi("pov"),
};

export function isDesktopApp(): boolean {
  return desktop.available();
}

export const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPod|iPhone|iPad/u.test(navigator.userAgent);

// macOS lists modifiers as symbols in this order, with no separators.
const MAC_MODIFIERS = [
  ["Alt", "⌥"],
  ["Shift", "⇧"],
  ["Ctrl", "⌘"],
] as const;

export function formatShortcutForPlatform(
  shortcut: string,
  mac: boolean,
): string {
  if (!mac) return shortcut;

  const parts = shortcut.split(/\s*\+\s*/u);
  const modifiers = MAC_MODIFIERS.filter(([name]) => parts.includes(name));
  const keys = parts.filter(
    (part) => !MAC_MODIFIERS.some(([name]) => name === part),
  );
  if (keys.length > 1 || modifiers.length + keys.length !== parts.length) {
    return shortcut.replaceAll("Ctrl", "⌘").replaceAll("Alt", "⌥");
  }

  return modifiers.map(([, symbol]) => symbol).join("") + (keys[0] ?? "");
}

export function formatShortcut(shortcut: string): string {
  return formatShortcutForPlatform(shortcut, isMac);
}
