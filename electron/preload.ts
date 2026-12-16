import { contextBridge, ipcRenderer } from "electron";
import * as Effect from "effect/Effect";

import { externalCall } from "../src/lib/external-call";
import type { SoulFireDesktopApi } from "../src/lib/desktop-api";
import type { ProviderResponse } from "../src/lib/provider-request-policy";

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each IPC channel handler in main.ts returns the type that its caller declares
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

/** The isolated preload owns its own IPC lifecycle. The context bridge returns promises to the renderer. */
function runPreload<A, E>(operation: Effect.Effect<A, E>): Promise<A> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- The sandboxed preload cannot share the main or renderer runtime.
  return Effect.runPromise(operation);
}

/** Invokes a channel whose caller expects no result. */
function invokeVoid(channel: string, ...args: unknown[]): Promise<void> {
  return runPreload(
    externalCall(() => invoke<unknown>(channel, ...args)).pipe(Effect.asVoid),
  );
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
    request: (request, signal) =>
      runPreload(
        Effect.gen(function* () {
          signal?.throwIfAborted();
          const id = nextProviderRequest++;
          const abort = () => {
            void runPreload(
              externalCall(() => invoke("providers:abort", id)).pipe(
                Effect.catchTag("ExternalCallError", () =>
                  Effect.logWarning("Provider cancellation failed"),
                ),
              ),
            );
          };
          signal?.addEventListener("abort", abort, { once: true });
          return yield* externalCall(() =>
            invoke<ProviderResponse>("providers:request", request, id),
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                signal?.removeEventListener("abort", abort);
              }),
            ),
          );
        }),
      ),
  },
  secrets: {
    get: (name) => invoke("secrets:get", name),
    set: (name, value) => invoke("secrets:set", name, value),
    delete: (name) => invokeVoid("secrets:delete", name),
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
    installNow: () => invokeVoid("updates:install-now"),
  },
  app: {
    quit: () => invokeVoid("app:quit"),
    setTheme: (theme) => invokeVoid("app:set-theme", theme),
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
    open: (options) => invoke("dialog:open", options),
    save: (options) => invoke("dialog:save", options),
  },
  discord: {
    updateActivity: (state: string, details?: string | null) =>
      invokeVoid("discord:update-activity", state, details),
  },
  fs: {
    mkdir: (targetPath, options) => invoke("fs:mkdir", targetPath, options),
    readDir: (targetPath) => invoke("fs:read-dir", targetPath),
    readTextFile: (targetPath) => invoke("fs:read-text-file", targetPath),
    watch: (watchPath, callback, options) =>
      runPreload(
        Effect.gen(function* () {
          const watchId = yield* externalCall(() =>
            invoke<number>("fs:watch", watchPath, options),
          );
          const unwatch = externalCall(() =>
            invoke<undefined>("fs:unwatch", watchId),
          );
          const unlisten = yield* externalCall(() =>
            subscribe(`fs:watch:${watchId}`, callback),
          ).pipe(
            Effect.onError(() =>
              unwatch.pipe(
                Effect.catchTag("ExternalCallError", () =>
                  Effect.logWarning("File watch rollback failed"),
                ),
              ),
            ),
          );
          return () =>
            runPreload(
              Effect.sync(unlisten).pipe(Effect.onExit(() => unwatch)),
            );
        }),
      ),
    writeTextFile: (targetPath, contents) =>
      invoke("fs:write-text-file", targetPath, contents),
  },
  integratedServer: {
    getDiagnostics: (afterLogId) =>
      invoke("integrated-server:get-diagnostics", afterLogId),
    openDataDirectory: () => invoke("integrated-server:open-data-directory"),
    selectJcmd: () => invoke("integrated-server:select-jcmd"),
    captureThreadDump: () => invoke("integrated-server:capture-thread-dump"),
    getVersion: () => invoke("integrated-server:get-version"),
    importCustomJar: (sourcePath) =>
      invoke("integrated-server:import-custom-jar", sourcePath),
    kill: () => invokeVoid("integrated-server:kill"),
    listCustomJars: () => invoke("integrated-server:list-custom-jars"),
    removeCustomJar: (jarId) =>
      invoke("integrated-server:remove-custom-jar", jarId),
    resetData: () => invokeVoid("integrated-server:reset-data"),
    run: (options) => invoke("integrated-server:run", options),
  },
  path: {
    appConfigDir: () => invoke("path:app-config-dir"),
    appLocalDataDir: () => invoke("path:app-local-data-dir"),
    downloadDir: () => invoke("path:download-dir"),
    resolve: (...paths: string[]) => invoke("path:resolve", ...paths),
  },
  shell: {
    openExternal: (target) => invokeVoid("shell:open-external", target),
    openPath: (target) => invoke("shell:open-path", target),
  },
  system: {
    getInfo: () => invoke("system:get-info"),
  },
  window: {
    close: (target) => invokeVoid("window:close", target),
    isMaximized: (target) => invoke("window:is-maximized", target),
    maximize: (target) => invokeVoid("window:maximize", target),
    minimize: (target) => invokeVoid("window:minimize", target),
    onResized: (callback, target) =>
      subscribe(
        target === "pov" ? "window:pov-resized" : "window:resized",
        callback,
      ),
    unmaximize: (target) => invokeVoid("window:unmaximize", target),
  },
};

contextBridge.exposeInMainWorld("soulfireElectron", desktopApi);
