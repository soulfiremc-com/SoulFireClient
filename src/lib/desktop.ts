import { runAppPromise } from "@/lib/runtime";
import { Effect, Result } from "effect";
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

/**
 * Calls the desktop bridge. A missing bridge rejects the returned Promise
 * instead of throwing, like a failed bridge call.
 */
function callDesktop<A>(
  call: (runtime: SoulFireDesktopApi) => Promise<A>,
): Promise<A> {
  const runtime = getDesktopRuntime();
  const attempt =
    runtime === null
      ? Result.fail(new Error("Electron desktop runtime is not available"))
      : Result.try({
          try: () => call(runtime),
          catch: (cause) =>
            cause instanceof Error ? cause : new Error(String(cause)),
        });
  return Result.isSuccess(attempt)
    ? attempt.success
    : Effect.fail(attempt.failure).pipe(runAppPromise);
}

/**
 * A desktop build can run this page with an older preload script that has no
 * update bridge. That build cannot announce updates, so report none.
 */
function updatesBridge(
  runtime: SoulFireDesktopApi,
): SoulFireDesktopApi["updates"] | undefined {
  return runtime.updates;
}

/** Older preload scripts have no secrets bridge. Their keys stay in localStorage. */
function secretsBridge(): SoulFireDesktopApi["secrets"] | undefined {
  return getDesktopRuntime()?.secrets;
}

function windowApi(target?: "pov") {
  return {
    close: () => callDesktop((runtime) => runtime.window.close(target)),
    isMaximized: () =>
      callDesktop((runtime) => runtime.window.isMaximized(target)),
    maximize: () => callDesktop((runtime) => runtime.window.maximize(target)),
    minimize: () => callDesktop((runtime) => runtime.window.minimize(target)),
    unmaximize: () =>
      callDesktop((runtime) => runtime.window.unmaximize(target)),
    onResized: (callback: () => void) =>
      callDesktop((runtime) => runtime.window.onResized(callback, target)),
  };
}

export const desktop = {
  providers: {
    request: (
      ...args: Parameters<SoulFireDesktopApi["providers"]["request"]>
    ) => callDesktop((runtime) => runtime.providers.request(...args)),
  },
  secrets: secretsBridge,
  pov: {
    onReleased: (callback: (target?: "pov") => void) =>
      callDesktop((runtime) => runtime.pov.onReleased(callback)),
    setCaptured: (captured: boolean, target?: "pov") =>
      callDesktop((runtime) => runtime.pov.setCaptured(captured, target)),
    onEscape: (callback: (event: DesktopPovEscape) => void) =>
      callDesktop((runtime) => runtime.pov.onEscape(callback)),
  },
  available(): boolean {
    return getDesktopRuntime() !== null;
  },
  updates: {
    getReady: (): Promise<string | null> =>
      callDesktop(
        (runtime) =>
          updatesBridge(runtime)?.getReady() ?? Promise.resolve(null),
      ),
    onReady: (callback: (version: string) => void): Promise<() => void> =>
      callDesktop(
        (runtime) =>
          updatesBridge(runtime)?.onReady(callback) ??
          Promise.resolve(() => {}),
      ),
    installNow: (): Promise<void> =>
      callDesktop((runtime) => runtime.updates.installNow()),
  },
  app: {
    quit: (): Promise<void> => callDesktop((runtime) => runtime.app.quit()),
    setTheme: (theme: DesktopTheme): Promise<void> =>
      callDesktop((runtime) => runtime.app.setTheme(theme)),
  },
  cast: {
    connect: (device: CastDevice, source: CastSource, relaunch = false) =>
      callDesktop((runtime) => runtime.cast.connect(device, source, relaunch)),
    discover: () => callDesktop((runtime) => runtime.cast.discover()),
    getState: () => callDesktop((runtime) => runtime.cast.getState()),
    stop: (id: string) => callDesktop((runtime) => runtime.cast.stop(id)),
    stopAll: () => callDesktop((runtime) => runtime.cast.stopAll()),
    setSettings: (settings: DisplaySettings) =>
      callDesktop((runtime) => runtime.cast.setSettings(settings)),
    onState: (callback: (state: CastState) => void) =>
      callDesktop((runtime) => runtime.cast.onState(callback)),
  },
  dialog: {
    open: (options: DesktopOpenDialogOptions) =>
      callDesktop((runtime) => runtime.dialog.open(options)),
    save: (options: DesktopSaveDialogOptions) =>
      callDesktop((runtime) => runtime.dialog.save(options)),
  },
  discord: {
    updateActivity: (state: string, details?: string | null): Promise<void> =>
      callDesktop((runtime) => runtime.discord.updateActivity(state, details)),
  },
  fs: {
    mkdir: (dirPath: string, options?: DesktopMkdirOptions): Promise<void> =>
      callDesktop((runtime) => runtime.fs.mkdir(dirPath, options)),
    readDir: (dirPath: string): Promise<DesktopFsEntry[]> =>
      callDesktop((runtime) => runtime.fs.readDir(dirPath)),
    readTextFile: (filePath: string): Promise<string> =>
      callDesktop((runtime) => runtime.fs.readTextFile(filePath)),
    watch: (
      watchPath: string,
      callback: (event: DesktopFsWatchEvent) => void,
      options?: DesktopFsWatchOptions,
    ): Promise<() => Promise<void>> =>
      callDesktop((runtime) => runtime.fs.watch(watchPath, callback, options)),
    writeTextFile: (filePath: string, contents: string): Promise<void> =>
      callDesktop((runtime) => runtime.fs.writeTextFile(filePath, contents)),
  },
  integratedServer: {
    getDiagnostics: (
      afterLogId?: number,
    ): Promise<DesktopIntegratedServerDiagnosticsUpdate> =>
      callDesktop((runtime) =>
        runtime.integratedServer.getDiagnostics(afterLogId),
      ),
    openDataDirectory: (): Promise<void> =>
      callDesktop((runtime) => runtime.integratedServer.openDataDirectory()),
    selectJcmd: (): Promise<string | null> =>
      callDesktop((runtime) => runtime.integratedServer.selectJcmd()),
    captureThreadDump: (): Promise<string> =>
      callDesktop((runtime) => runtime.integratedServer.captureThreadDump()),
    getVersion: (): Promise<string> =>
      callDesktop((runtime) => runtime.integratedServer.getVersion()),
    importCustomJar: (
      sourcePath: string,
    ): Promise<DesktopCustomSoulFireServerJar> =>
      callDesktop((runtime) =>
        runtime.integratedServer.importCustomJar(sourcePath),
      ),
    kill: (): Promise<void> =>
      callDesktop((runtime) => runtime.integratedServer.kill()),
    listCustomJars: (): Promise<DesktopCustomSoulFireServerJar[]> =>
      callDesktop((runtime) => runtime.integratedServer.listCustomJars()),
    removeCustomJar: (jarId: string): Promise<void> =>
      callDesktop((runtime) => runtime.integratedServer.removeCustomJar(jarId)),
    resetData: (): Promise<void> =>
      callDesktop((runtime) => runtime.integratedServer.resetData()),
    run: (options: {
      forceSoftwareRendering?: boolean;
      jarSource?: DesktopIntegratedServerJarSource;
      jvmArgs: string[];
    }): Promise<DesktopIntegratedServerCredentials | null> =>
      callDesktop((runtime) => runtime.integratedServer.run(options)),
  },
  path: {
    appConfigDir: (): Promise<string> =>
      callDesktop((runtime) => runtime.path.appConfigDir()),
    appLocalDataDir: (): Promise<string> =>
      callDesktop((runtime) => runtime.path.appLocalDataDir()),
    downloadDir: (): Promise<string> =>
      callDesktop((runtime) => runtime.path.downloadDir()),
    resolve: (...paths: string[]): Promise<string> =>
      callDesktop((runtime) => runtime.path.resolve(...paths)),
  },
  shell: {
    openExternal: (target: string): Promise<void> =>
      callDesktop((runtime) => runtime.shell.openExternal(target)),
    openPath: (target: string): Promise<string> =>
      callDesktop((runtime) => runtime.shell.openPath(target)),
  },
  system: {
    getInfo: (): Promise<DesktopSystemInfo> =>
      callDesktop((runtime) => runtime.system.getInfo()),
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
