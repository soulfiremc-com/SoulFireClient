import serverRelease from "../../soulfire-server-version.txt?raw";
import { type App, dialog, shell } from "electron";
import { Effect, FileSystem, Path } from "effect";
import {
  getSoulFireServerVersion,
  importCustomJar,
  listCustomSoulFireServerJars,
  removeCustomSoulFireServerJar,
  resetIntegratedData,
  runIntegratedServerEffect,
} from "../native/integrated-server";
import {
  captureIntegratedThreadDump,
  getIntegratedDiagnostics,
  integratedDataDirectory,
  validateJcmd,
} from "../native/integrated-server-diagnostics";
import {
  IntegratedServerError,
  type IntegratedServerState,
  killIntegratedServer,
  runMainProcessEffect,
} from "../native/integrated-server-process";
import type { PathAccess } from "../native/path-access";
import {
  DiagnosticsArgs,
  NoArgs,
  RunIntegratedServerArgs,
  StringArg,
} from "./args";
import type { HandleIpc } from "./handle";

export function registerIntegratedServerIpc(
  handleIpc: HandleIpc,
  {
    app,
    state,
    pathAccess,
    allowOpenFile,
  }: {
    app: App;
    state: IntegratedServerState;
    pathAccess: PathAccess;
    /** Lets the renderer open this file with the shell later. */
    allowOpenFile: (filePath: string) => void;
  },
): void {
  handleIpc("integrated-server:get-version", NoArgs, () =>
    getSoulFireServerVersion(app, serverRelease.trim()),
  );

  handleIpc(
    "integrated-server:get-diagnostics",
    DiagnosticsArgs,
    (_window, afterLogId) =>
      runMainProcessEffect(getIntegratedDiagnostics(app, state, afterLogId)),
  );

  handleIpc("integrated-server:open-data-directory", NoArgs, () =>
    runMainProcessEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = integratedDataDirectory(path, app, state);
        yield* fs.makeDirectory(directory, { recursive: true });
        const error = yield* Effect.promise(() => shell.openPath(directory));
        if (error) return yield* IntegratedServerError.make({ message: error });
        return undefined;
      }),
    ),
  );

  handleIpc("integrated-server:select-jcmd", NoArgs, (window) =>
    runMainProcessEffect(
      Effect.gen(function* () {
        const result = yield* Effect.promise(() =>
          dialog.showOpenDialog(window, {
            title: "Choose jcmd from JDK 25",
            properties: ["openFile"],
          }),
        );
        const executable = result.filePaths[0];
        if (result.canceled || !executable) return null;
        yield* validateJcmd(executable);
        state.jcmdPath = executable;
        return executable;
      }),
    ),
  );

  handleIpc("integrated-server:capture-thread-dump", NoArgs, () =>
    runMainProcessEffect(
      captureIntegratedThreadDump(app, state).pipe(
        Effect.tap((dumpPath) =>
          Effect.sync(() => {
            allowOpenFile(dumpPath);
          }),
        ),
      ),
    ),
  );

  handleIpc("integrated-server:list-custom-jars", NoArgs, () =>
    listCustomSoulFireServerJars(app),
  );

  handleIpc(
    "integrated-server:import-custom-jar",
    StringArg,
    (_window, sourcePath) =>
      runMainProcessEffect(
        Effect.gen(function* () {
          const path = yield* Path.Path;
          if (
            !pathAccess.isGrantedFile(sourcePath) ||
            path.extname(sourcePath).toLowerCase() !== ".jar"
          ) {
            return yield* IntegratedServerError.make({
              message: "Choose the server jar in the file dialog first",
            });
          }
          return yield* importCustomJar(app, sourcePath);
        }),
      ),
  );

  handleIpc(
    "integrated-server:remove-custom-jar",
    StringArg,
    (_window, jarId) => removeCustomSoulFireServerJar(app, jarId),
  );

  handleIpc("integrated-server:kill", NoArgs, () =>
    killIntegratedServer(state),
  );

  handleIpc("integrated-server:reset-data", NoArgs, () =>
    resetIntegratedData(app, state),
  );

  handleIpc(
    "integrated-server:run",
    RunIntegratedServerArgs,
    (_window, options) =>
      runMainProcessEffect(
        runIntegratedServerEffect(
          app,
          state,
          [...options.jvmArgs],
          options.jarSource ?? { type: "official" },
          serverRelease.trim(),
          options.forceSoftwareRendering === true,
        ).pipe(
          Effect.map((credentials) => {
            if (credentials === null) return null;
            const [address, token] = credentials.split("\n");
            return { address, token };
          }),
        ),
      ),
  );
}
