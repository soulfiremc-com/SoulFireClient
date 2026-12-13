import { contextBridge, ipcRenderer } from "electron";
import type { SoulFireDesktopApi } from "../src/lib/desktop-api";

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each IPC channel handler in main.ts returns the type that its caller declares
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- callers declare the payload type of the IPC channel they subscribe to
function subscribe<T>(
  channel: string,
  callback: (payload: T) => void,
): Promise<() => void> {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return Promise.resolve(() => {
    ipcRenderer.removeListener(channel, listener);
  });
}

// Identifies provider requests within this window, so they can be cancelled.
let nextProviderRequest = 0;

const desktopApi: SoulFireDesktopApi = {
  providers: {
    request: async (request, signal) => {
      signal?.throwIfAborted();
      const id = nextProviderRequest++;
      const abort = () => {
        void invoke("providers:abort", id);
      };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        return await invoke("providers:request", request, id);
      } finally {
        signal?.removeEventListener("abort", abort);
      }
    },
  },
  secrets: {
    get: (name) => invoke("secrets:get", name),
    set: (name, value) => invoke("secrets:set", name, value),
    delete: async (name) => {
      await invoke("secrets:delete", name);
    },
  },
  pov: {
    onReleased: (callback) => subscribe("pov:released", callback),
    setCaptured: (captured, target) =>
      invoke("pov:set-captured", captured, target),
    onEscape: (callback) => subscribe("pov:escape", callback),
  },
  updates: {
    getReady: () => invoke("updates:get-ready"),
    onReady: (callback) => subscribe("updates:ready", callback),
    installNow: async () => {
      await invoke("updates:install-now");
    },
  },
  app: {
    quit: async () => {
      await invoke("app:quit");
    },
    setTheme: async (theme) => {
      await invoke("app:set-theme", theme);
    },
  },
  cast: {
    connect: (device, source, relaunch = false) =>
      invoke("cast:connect", { device, source, relaunch }),
    discover: () => invoke("cast:discover"),
    getState: () => invoke("cast:get-state"),
    stop: (id) => invoke("cast:stop", id),
    stopAll: () => invoke("cast:stop-all"),
    setSettings: (settings) => invoke("cast:settings", settings),
    onState: (callback) => subscribe("cast:state", callback),
  },
  dialog: {
    open: async (options) => invoke("dialog:open", options),
    save: async (options) => invoke("dialog:save", options),
  },
  discord: {
    updateActivity: async (state: string, details?: string | null) => {
      await invoke("discord:update-activity", state, details);
    },
  },
  fs: {
    mkdir: async (targetPath, options) =>
      invoke("fs:mkdir", targetPath, options),
    readDir: async (targetPath) => invoke("fs:read-dir", targetPath),
    readTextFile: async (targetPath) => invoke("fs:read-text-file", targetPath),
    watch: async (watchPath, callback, options) => {
      const watchId = await invoke<number>("fs:watch", watchPath, options);
      const unlisten = await subscribe(`fs:watch:${watchId}`, callback);

      return () => {
        unlisten();
        void invoke("fs:unwatch", watchId);
      };
    },
    writeTextFile: async (targetPath, contents) =>
      invoke("fs:write-text-file", targetPath, contents),
  },
  integratedServer: {
    getDiagnostics: async (afterLogId) =>
      invoke("integrated-server:get-diagnostics", afterLogId),
    openDataDirectory: async () =>
      invoke("integrated-server:open-data-directory"),
    selectJcmd: async () => invoke("integrated-server:select-jcmd"),
    captureThreadDump: async () =>
      invoke("integrated-server:capture-thread-dump"),
    getVersion: async () => invoke("integrated-server:get-version"),
    importCustomJar: async (sourcePath) =>
      invoke("integrated-server:import-custom-jar", sourcePath),
    kill: async () => {
      await invoke("integrated-server:kill");
    },
    listCustomJars: async () => invoke("integrated-server:list-custom-jars"),
    removeCustomJar: async (jarId) =>
      invoke("integrated-server:remove-custom-jar", jarId),
    resetData: async () => {
      await invoke("integrated-server:reset-data");
    },
    run: async (options) => invoke("integrated-server:run", options),
  },
  path: {
    appConfigDir: async () => invoke("path:app-config-dir"),
    appLocalDataDir: async () => invoke("path:app-local-data-dir"),
    downloadDir: async () => invoke("path:download-dir"),
    resolve: async (...paths: string[]) => invoke("path:resolve", ...paths),
  },
  shell: {
    openExternal: async (target) => {
      await invoke("shell:open-external", target);
    },
    openPath: async (target) => invoke("shell:open-path", target),
  },
  system: {
    getInfo: async () => invoke("system:get-info"),
  },
  window: {
    close: async (target) => {
      await invoke("window:close", target);
    },
    isMaximized: async (target) => invoke("window:is-maximized", target),
    maximize: async (target) => {
      await invoke("window:maximize", target);
    },
    minimize: async (target) => {
      await invoke("window:minimize", target);
    },
    onResized: async (callback, target) =>
      subscribe(
        target === "pov" ? "window:pov-resized" : "window:resized",
        callback,
      ),
    unmaximize: async (target) => {
      await invoke("window:unmaximize", target);
    },
  },
};

contextBridge.exposeInMainWorld("soulfireElectron", desktopApi);
