import { serialAccess } from "../../src/lib/serial-access";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- sha256FileHex hashes archives chunk by chunk, and Effect's Digest service only hashes a whole buffer at once.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import net from "node:net";
import type { App } from "electron";
import {
  Clock,
  DateTime,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Schema,
  Schedule,
  Stream,
} from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { ChildProcess } from "effect/process";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as tar from "tar";
import { getAppLocalDataDir } from "./app-paths";
import {
  checkpointPaths,
  downloadToFileEffect,
} from "./integrated-server-download";
import {
  recordIntegratedServerPid,
  stopStaleIntegratedServer,
} from "./integrated-server-pid";
import { hasJarManifest } from "./jar-manifest";
import { findBlockedJvmArg } from "./jvm-args";
import {
  appendIntegratedLog,
  type IntegratedServerState,
  killIntegratedServerEffect,
  runMainProcessEffect,
  startIntegratedOperation,
  waitForIntegratedServerReady,
  IntegratedServerError,
  IntegratedServerPreparationError,
} from "./integrated-server-process";

const require = createRequire(__filename);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- adm-zip is loaded with require so its types are declared here
const AdmZip = require("adm-zip") as new (archive: Buffer) => {
  extractAllToAsync: (
    targetPath: string,
    overwrite?: boolean,
  ) => Promise<unknown>;
};

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodeJarIndex = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

// Only the fields SoulFire reads. A response without them counts as incomplete.
const JvmMetadata = Schema.Array(
  Schema.Struct({
    binary: Schema.optionalKey(
      Schema.Struct({
        package: Schema.optionalKey(
          Schema.Struct({
            checksum: Schema.optionalKey(Schema.String),
            link: Schema.optionalKey(Schema.String),
          }),
        ),
      }),
    ),
    release_name: Schema.optionalKey(Schema.String),
  }),
);
const SoulFireRelease = Schema.Struct({
  assets: Schema.optionalKey(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      digest: Schema.optionalKey(Schema.String),
    }).pipe(Schema.Array),
  ),
});

function fetchMetadata<S extends Schema.Decoder<unknown>>(
  url: string,
  schema: S,
  errorMessage: string,
  incompleteMessage: string,
  headers?: Record<string, string>,
) {
  return HttpClient.get(url, headers ? { headers } : undefined).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.timeout("30 seconds"),
    Effect.retry({
      times: 2,
      schedule: Schedule.exponential("500 millis"),
      while: HttpClient.isTransientError,
    }),
    Effect.mapError(() =>
      IntegratedServerError.make({ message: errorMessage }),
    ),
    Effect.flatMap((response) =>
      response.json.pipe(
        Effect.timeout("30 seconds"),
        Effect.mapError(() =>
          IntegratedServerError.make({ message: errorMessage }),
        ),
      ),
    ),
    Effect.flatMap((data) =>
      Schema.decodeEffect(schema)(data).pipe(
        Effect.mapError(() =>
          IntegratedServerError.make({ message: incompleteMessage }),
        ),
      ),
    ),
  );
}

/** Runs a file step without cancelling it midway, such as a file write. */
const preparationStep = <A, R>(
  step: Effect.Effect<A, PlatformError.PlatformError, R>,
) =>
  step.pipe(
    Effect.mapError((cause) =>
      IntegratedServerPreparationError.make({ cause }),
    ),
    Effect.uninterruptible,
  );

/** Runs a Promise step without cancelling it midway, such as an extraction. */
const preparationPromise = <A>(operation: () => Promise<A>) =>
  Effect.uninterruptible(
    Effect.tryPromise({
      try: operation,
      catch: (cause) => IntegratedServerPreparationError.make({ cause }),
    }),
  );

const makeDirectory = (directory: string) =>
  FileSystem.FileSystem.use((fs) =>
    preparationStep(fs.makeDirectory(directory, { recursive: true })),
  );

const removePath = (targetPath: string, recursive = false) =>
  FileSystem.FileSystem.use((fs) =>
    preparationStep(fs.remove(targetPath, { force: true, recursive })),
  );

const renamePath = (from: string, to: string) =>
  FileSystem.FileSystem.use((fs) => preparationStep(fs.rename(from, to)));

function temporaryPath(filePath: string, recursive = false) {
  const remove = removePath(filePath, recursive);
  return Effect.acquireRelease(remove, () =>
    remove.pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          "Could not remove a temporary server file",
          error.cause,
        ),
      ),
    ),
  );
}

const exists = (targetPath: string) =>
  FileSystem.FileSystem.use((fs) =>
    fs.stat(targetPath).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    ),
  );

// Effect's Path has no delimiter. Node uses these separators for search paths.
const pathDelimiter = process.platform === "win32" ? ";" : ":";

const ROOT_USER_UUID = "00000000-0000-0000-0000-000000000000";

// An empty entry in a library search path means the current directory, which
// for Java is the writable data directory. Only keep real entries.
function libraryPath(
  path: Path.Path,
  javaHomeDir: string,
  parent: string | undefined,
) {
  return [
    path.join(javaHomeDir, "lib"),
    path.join(javaHomeDir, "lib", "server"),
    ...(parent ?? "").split(pathDelimiter),
  ]
    .filter((entry) => entry !== "")
    .join(pathDelimiter);
}

export const integratedServerEnvironment = Effect.fn(
  "integratedServerEnvironment",
)(function* (javaHomeDir: string, parentEnvironment: NodeJS.ProcessEnv) {
  const path = yield* Path.Path;
  return {
    ...parentEnvironment,
    JAVA_HOME: javaHomeDir,
    LD_LIBRARY_PATH: libraryPath(
      path,
      javaHomeDir,
      parentEnvironment["LD_LIBRARY_PATH"],
    ),
    DYLD_LIBRARY_PATH: libraryPath(
      path,
      javaHomeDir,
      parentEnvironment["DYLD_LIBRARY_PATH"],
    ),
  };
});

export type IntegratedServerJarSource =
  | {
      type: "official";
    }
  | {
      jarId: string;
      type: "custom";
    };

export interface CustomSoulFireServerJar {
  id: string;
  importedAt: string;
  originalName: string;
  path: string;
  sha256: string;
  size: number;
}

const soulFireServerVersion = Effect.fn("soulFireServerVersion")(function* (
  app: App,
  fallbackVersion: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const versionPath = path.join(
    app.getAppPath(),
    "soulfire-server-version.txt",
  );
  // Keep the embedded server pin if the packaged override is missing or malformed.
  const contents = yield* fs
    .readFileString(versionPath)
    .pipe(Effect.orElseSucceed(() => ""));
  const version = contents.trim();
  return /^\d+\.\d+\.\d+(?:-[\da-z]+(?:[.-][\da-z]+)*)?$/iu.test(version)
    ? version
    : fallbackVersion;
});

export function getSoulFireServerVersion(
  app: App,
  fallbackVersion: string,
): Promise<string> {
  return runMainProcessEffect(soulFireServerVersion(app, fallbackVersion));
}

/** Stops the integrated server, then deletes the downloaded JVM and jars. */
export function resetIntegratedData(
  app: App,
  state: IntegratedServerState,
): Promise<void> {
  return runMainProcessEffect(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const appLocalDataDir = getAppLocalDataDir(path, app);
      yield* killIntegratedServerEffect(state);
      yield* removePath(path.join(appLocalDataDir, "jvm-25"), true);
      const checkpoint = checkpointPaths(
        path.join(appLocalDataDir, "jvm-25.download"),
      );
      yield* removePath(checkpoint.partial);
      yield* removePath(checkpoint.metadata);
      yield* removePath(path.join(appLocalDataDir, "jars"), true);
    }),
  );
}

const CUSTOM_JAR_ID = /^[\da-f]{64}$/u;

const prepareIntegratedServer = Effect.fn("prepareIntegratedServer")(function* (
  app: App,
  state: IntegratedServerState,
  jvmArgs: string[],
  jarSource: IntegratedServerJarSource,
  fallbackVersion: string,
  forceSoftwareRendering: boolean,
  signal: AbortSignal,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const report = (message: string) => {
    if (!signal.aborted) appendIntegratedLog(state, message);
  };
  state.diagnostics.operation = "settings";
  const blockedArg = findBlockedJvmArg(jvmArgs);
  if (blockedArg !== null) {
    return yield* IntegratedServerError.make({
      message: `The JVM argument "${blockedArg}" is not allowed because it can load code from outside SoulFire. Remove it from the JVM arguments.`,
    });
  }
  // Custom jar IDs are SHA-256 hashes. The ID becomes part of the data
  // directory path, so reject anything else before it is used there.
  if (jarSource.type === "custom" && !CUSTOM_JAR_ID.test(jarSource.jarId)) {
    return yield* IntegratedServerError.make({
      message: "Custom SoulFire server jar is no longer available",
    });
  }
  const serverVersion = yield* soulFireServerVersion(app, fallbackVersion);
  if (
    forceSoftwareRendering &&
    jarSource.type === "official" &&
    Number(serverVersion.split(".")[0]) === 2 &&
    Number(serverVersion.split(".")[1]) < 11
  ) {
    return yield* IntegratedServerError.make({
      message:
        "Software rendering requires SoulFire server 2.11 or newer. Import an updated server jar or turn off software rendering.",
    });
  }
  const appLocalDataDir = getAppLocalDataDir(path, app);
  yield* makeDirectory(appLocalDataDir);

  const jvmDir = path.join(appLocalDataDir, "jvm-25");
  state.diagnostics.dataDirectory =
    jarSource.type === "custom"
      ? path.join(appLocalDataDir, "soulfire-custom", jarSource.jarId)
      : path.join(appLocalDataDir, "soulfire");
  state.diagnostics.operation = "runtime";
  const onRetained = () => {
    state.diagnostics.canResume = true;
  };
  const { javaHomeDir, javaExecPath } = yield* ensureJvm(
    jvmDir,
    report,
    signal,
    onRetained,
  );

  state.diagnostics.operation = "server";
  const { jarPath: soulFireJarPath, runDir: soulFireRunDir } =
    yield* resolveSoulFireJar(
      app,
      appLocalDataDir,
      serverVersion,
      jarSource,
      report,
      signal,
      onRetained,
    );
  yield* makeDirectory(soulFireRunDir);

  state.diagnostics.operation = "launch";
  const availablePort = yield* findRandomAvailablePort;

  // A Java process from a crashed session would share the data directory.
  const pidFilePath = path.join(appLocalDataDir, "integrated-server.pid");
  yield* Effect.uninterruptible(stopStaleIntegratedServer(pidFilePath, report));

  Object.assign(state.diagnostics, {
    javaPath: javaExecPath,
    jarPath: soulFireJarPath,
    dataDirectory: soulFireRunDir,
    port: availablePort,
  });
  report("Starting SoulFire server...");
  if (forceSoftwareRendering) {
    report("Forcing software rendering for the integrated server.");
  }

  const startedAt = yield* Clock.currentTimeMillis;
  const environment = yield* integratedServerEnvironment(
    javaHomeDir,
    process.env,
  );
  yield* waitForIntegratedServerReady(
    state,
    ChildProcess.make(
      javaExecPath,
      [
        ...defaultJavaArgs,
        ...jvmArgs,
        ...(forceSoftwareRendering ? ["-Dsf.vulkan.software=true"] : []),
        `-Dsf.grpc.port=${availablePort}`,
        "-jar",
        soulFireJarPath,
      ],
      {
        cwd: soulFireRunDir,
        env: environment,
        // Keep Java in the app's process group, and stdin open for the
        // console stop command on Windows.
        detached: false,
        stdin: { stream: "pipe", endOnDone: false },
        windowsHide: true,
      },
    ),
    (child) =>
      recordIntegratedServerPid(
        child,
        pidFilePath,
        soulFireJarPath,
        startedAt,
        report,
      ),
  );

  const secretKey = yield* preparationStep(
    fs.readFile(path.join(soulFireRunDir, "secret-key.bin")),
  );
  const token = yield* createRootApiToken(secretKey);
  return `http://127.0.0.1:${availablePort}\n${token}`;
});

export function runIntegratedServerEffect(
  app: App,
  state: IntegratedServerState,
  jvmArgs: string[],
  jarSource: IntegratedServerJarSource,
  fallbackVersion: string,
  forceSoftwareRendering = false,
) {
  const prepare = (signal: AbortSignal) =>
    prepareIntegratedServer(
      app,
      state,
      jvmArgs,
      jarSource,
      fallbackVersion,
      forceSoftwareRendering,
      signal,
    );
  return startIntegratedOperation(state, prepare);
}

export function listCustomSoulFireServerJars(
  app: App,
): Promise<CustomSoulFireServerJar[]> {
  return runMainProcessEffect(
    updateCustomJarIndex(app, (jars) =>
      Effect.forEach(
        jars,
        (jar) =>
          exists(jar.path).pipe(Effect.map((found) => (found ? [jar] : []))),
        { concurrency: "unbounded" },
      ).pipe(
        Effect.map((found) => {
          const existingJars = found.flat();
          return {
            jars: existingJars.length === jars.length ? null : existingJars,
            result: existingJars.toSorted((a, b) =>
              b.importedAt.localeCompare(a.importedAt),
            ),
          };
        }),
      ),
    ),
  );
}

export const importCustomJar = Effect.fn("importCustomJar")(function* (
  app: App,
  sourcePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (path.extname(sourcePath).toLowerCase() !== ".jar") {
    return yield* IntegratedServerError.make({
      message: "Custom SoulFire server file must be a jar",
    });
  }
  const fileStat = yield* preparationStep(fs.stat(sourcePath));
  if (fileStat.type !== "File") {
    return yield* IntegratedServerError.make({
      message: "Custom SoulFire server jar path is not a file",
    });
  }

  const customJarsDir = getCustomJarsDir(path, app);
  yield* makeDirectory(customJarsDir);
  // Check and hash the copy, so a source that changes during import cannot
  // be stored under a hash that does not match its content.
  const importId = yield* SecureRandom.SecureRandom.use((random) =>
    random.uuidV4(),
  );
  const temporaryJarPath = path.join(
    customJarsDir,
    `import-${importId}.jar.tmp`,
  );
  yield* temporaryPath(temporaryJarPath);
  yield* preparationStep(fs.copyFile(sourcePath, temporaryJarPath));
  const hasManifest = yield* hasJarManifest(temporaryJarPath).pipe(
    Effect.orElseSucceed(() => false),
  );
  if (!hasManifest) {
    return yield* IntegratedServerError.make({
      message:
        "Custom SoulFire server jar is not a valid jar file with a manifest",
    });
  }
  const sha256 = yield* sha256FileHex(temporaryJarPath);
  const size = Number((yield* preparationStep(fs.stat(temporaryJarPath))).size);
  const jarPath = customJarPath(path, app, sha256);
  // A running server can lock the existing jar on Windows, so keep a
  // matching copy instead of replacing it.
  const existingSha256 = (yield* exists(jarPath))
    ? yield* sha256FileHex(jarPath).pipe(Effect.orElseSucceed(() => null))
    : null;
  if (existingSha256 !== sha256) yield* renamePath(temporaryJarPath, jarPath);

  const importedAt = yield* DateTime.now;
  const jar: CustomSoulFireServerJar = {
    id: sha256,
    importedAt: DateTime.formatIso(importedAt),
    originalName: path.basename(sourcePath),
    path: jarPath,
    sha256,
    size,
  };
  yield* updateCustomJarIndex(app, (jars) =>
    Effect.succeed({
      jars: [jar, ...jars.filter((existingJar) => existingJar.id !== jar.id)],
      result: undefined,
    }),
  );
  return jar;
}, Effect.scoped);

export function removeCustomSoulFireServerJar(
  app: App,
  jarId: string,
): Promise<void> {
  return runMainProcessEffect(
    updateCustomJarIndex(app, (jars) =>
      (CUSTOM_JAR_ID.test(jarId)
        ? Path.Path.use((path) => removePath(customJarPath(path, app, jarId)))
        : Effect.void
      ).pipe(
        Effect.as({
          jars: jars.filter((entry) => entry.id !== jarId),
          result: undefined,
        }),
      ),
    ),
  );
}

function resolveSoulFireJar(
  app: App,
  appLocalDataDir: string,
  serverVersion: string,
  jarSource: IntegratedServerJarSource,
  report: (message: string) => void,
  signal: AbortSignal,
  onRetained: () => void,
) {
  return Effect.gen(function* () {
    const path = yield* Path.Path;
    if (jarSource.type === "custom") {
      const jar = yield* updateCustomJarIndex(app, (jars) =>
        Effect.succeed({
          jars: null,
          result: jars.find((entry) => entry.id === jarSource.jarId) ?? null,
        }),
      );
      if (jar === null || !(yield* exists(jar.path))) {
        return yield* IntegratedServerError.make({
          message: "Custom SoulFire server jar is no longer available",
        });
      }

      report(`Using custom SoulFire jar: ${jar.originalName}`);

      return {
        jarPath: jar.path,
        runDir: path.join(appLocalDataDir, "soulfire-custom", jar.id),
      };
    }

    const jarsDir = path.join(appLocalDataDir, "jars");
    yield* makeDirectory(jarsDir);

    const soulFireJarName = `SoulFireDedicated-${serverVersion}.jar`;
    const soulFireJarPath = path.join(jarsDir, soulFireJarName);
    yield* ensureSoulFireJar(
      serverVersion,
      soulFireJarName,
      soulFireJarPath,
      report,
      signal,
      onRetained,
    );

    return {
      jarPath: soulFireJarPath,
      runDir: path.join(appLocalDataDir, "soulfire"),
    };
  });
}

function getCustomJarsDir(path: Path.Path, app: App): string {
  return path.join(getAppLocalDataDir(path, app), "custom-jars");
}

function customJarPath(path: Path.Path, app: App, sha256: string): string {
  return path.join(getCustomJarsDir(path, app), `${sha256}.jar`);
}

const decodeCustomJarIndex = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ jars: Schema.Array(Schema.Unknown) })),
);
const isCustomJarEntry = Schema.is(
  Schema.Struct({
    id: Schema.String,
    importedAt: Schema.String,
    originalName: Schema.String,
    sha256: Schema.String,
    size: Schema.Finite,
  }),
);

const customJarIndexLock = serialAccess();

/**
 * Runs one read or update of the custom jar index at a time. The update
 * returns the new jar list, or null to leave the file unchanged.
 */
function updateCustomJarIndex<A, E, R>(
  app: App,
  update: (
    jars: CustomSoulFireServerJar[],
  ) => Effect.Effect<
    { jars: CustomSoulFireServerJar[] | null; result: A },
    E,
    R
  >,
): Effect.Effect<
  A,
  E | IntegratedServerPreparationError,
  FileSystem.FileSystem | Path.Path | R
> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const indexPath = path.join(getCustomJarsDir(path, app), "index.json");
    const current = yield* readCustomJarIndex(app);
    const { jars, result } = yield* update(current);
    if (jars !== null) {
      yield* makeDirectory(path.dirname(indexPath));
      const temporary = `${indexPath}.tmp`;
      const index = yield* encodeJarIndex({ jars }).pipe(
        Effect.mapError((cause) =>
          IntegratedServerPreparationError.make({ cause }),
        ),
      );
      yield* preparationStep(fs.writeFileString(temporary, `${index}\n`));
      yield* renamePath(temporary, indexPath);
    }
    return result;
  }).pipe(customJarIndexLock);
}

function readCustomJarIndex(
  app: App,
): Effect.Effect<
  CustomSoulFireServerJar[],
  IntegratedServerPreparationError,
  FileSystem.FileSystem | Path.Path
> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const indexPath = path.join(getCustomJarsDir(path, app), "index.json");
    const contents = yield* fs.readFileString(indexPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      Effect.mapError((cause) =>
        IntegratedServerPreparationError.make({ cause }),
      ),
    );
    if (contents === null) return [];
    // Paths come from the ID, so an edited index cannot point at other files.
    return yield* decodeCustomJarIndex(contents).pipe(
      Effect.map((index) =>
        index.jars
          .filter(isCustomJarEntry)
          .filter((jar) => CUSTOM_JAR_ID.test(jar.id))
          .map((jar) => ({
            id: jar.id,
            importedAt: jar.importedAt,
            originalName: jar.originalName,
            path: customJarPath(path, app, jar.id),
            sha256: jar.sha256,
            size: jar.size,
          })),
      ),
      // Keep the damaged file for recovery and start with an empty list.
      Effect.catch(() =>
        renamePath(indexPath, `${indexPath}.invalid`).pipe(Effect.as([])),
      ),
    );
  });
}

// Keep the runtime smoke check on the same VM options as a local start.
export const defaultJavaArgs = [
  "-XX:StackShadowPages=32",
  "--add-exports=java.base/jdk.internal.misc=ALL-UNNAMED",
  "-XX:+UseStringDeduplication",
  ...(process.platform === "darwin" ? ["-XstartOnFirstThread"] : []),
] as const;

type JavaTarget = Pick<NodeJS.Process, "platform" | "arch">;

// Temurin publishes Java 25 for Windows x64, but its Windows ARM64 feed
// has no Java 25 runtime. Use the native Zulu community JRE on that target.
const WindowsArmMetadata = Schema.Array(
  Schema.Struct({
    name: Schema.String.check(
      Schema.isPattern(
        /^zulu25(?:\.\d+)+-ca-jre25(?:\.\d+)+-win_aarch64\.zip$/u,
      ),
    ),
    sha256_hash: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  }),
);

const jvmRelease = Effect.fn("jvmRelease")(function* ({
  platform,
  arch,
}: JavaTarget) {
  const failed = "Failed to fetch JVM metadata";
  const incomplete = "JVM metadata was incomplete";
  if (platform === "win32" && arch === "arm64") {
    const [release] = yield* fetchMetadata(
      "https://api.azul.com/metadata/v1/zulu/packages/?java_version=25&os=windows&arch=aarch64&archive_type=zip&java_package_type=jre&javafx_bundled=false&release_status=ga&availability_types=CA&latest=true&include_fields=sha256_hash&page_size=1",
      WindowsArmMetadata,
      failed,
      incomplete,
    );
    if (!release)
      return yield* IntegratedServerError.make({ message: incomplete });
    return {
      checksum: release.sha256_hash,
      downloadUrl: `https://cdn.azul.com/zulu/bin/${release.name}`,
      directory: release.name.slice(0, -".zip".length),
    };
  }
  const jvmUrl = `https://api.adoptium.net/v3/assets/latest/25/hotspot?architecture=${detectArchitecture(arch)}&image_type=jre&os=${detectOs(platform)}&vendor=eclipse`;
  const metadata = yield* fetchMetadata(
    jvmUrl,
    JvmMetadata,
    failed,
    incomplete,
  );
  const release = metadata[0];
  const checksum = release?.binary?.package?.checksum;
  const downloadUrl = release?.binary?.package?.link;
  const releaseName = release?.release_name;
  if (!checksum || !downloadUrl || !releaseName)
    return yield* IntegratedServerError.make({
      message: incomplete,
    });

  return { checksum, downloadUrl, directory: `${releaseName}-jre` };
});

function javaLocation(
  path: Path.Path,
  directory: string,
  platform: NodeJS.Platform,
) {
  const javaHomeDir =
    platform === "darwin"
      ? path.join(directory, "Contents", "Home")
      : directory;
  const javaExecPath = path.join(
    javaHomeDir,
    "bin",
    platform === "win32" ? "java.exe" : "java",
  );
  return { javaHomeDir, javaExecPath };
}

export function ensureJvm(
  jvmDir: string,
  report: (message: string) => void,
  signal: AbortSignal,
  onRetained: () => void,
  target: JavaTarget = process,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const location = javaLocation(path, jvmDir, target.platform);
      if (yield* exists(location.javaExecPath)) {
        report("JVM detected");
        return location;
      }
      report("Fetching JVM data...");
      const { checksum, downloadUrl, directory } = yield* jvmRelease(target);
      const archiveTmpPath = `${jvmDir}.download`;
      const extractTmpRoot = `${jvmDir}.extract`;
      yield* temporaryPath(archiveTmpPath);
      yield* temporaryPath(extractTmpRoot, true);
      yield* downloadToFileEffect(
        downloadUrl,
        archiveTmpPath,
        signal,
        (percent) => {
          report(`Downloading JVM... ${percent}%`);
        },
        fetch,
        { checksum, onRetained },
      );
      yield* verifyFileChecksum(archiveTmpPath, checksum, "JVM");
      report("Extracting JVM...");
      yield* makeDirectory(extractTmpRoot);
      if (downloadUrl.endsWith(".zip")) {
        // Read the archive without blocking the main process. adm-zip
        // inflates entries asynchronously.
        const archive = yield* preparationStep(fs.readFile(archiveTmpPath));
        yield* preparationPromise(() =>
          new AdmZip(
            Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength),
          ).extractAllToAsync(extractTmpRoot, true),
        );
      } else if (downloadUrl.endsWith(".tar.gz")) {
        yield* preparationPromise(() =>
          tar.x({ cwd: extractTmpRoot, file: archiveTmpPath }),
        );
      } else {
        return yield* IntegratedServerError.make({
          message: "Unsupported JVM archive type",
        });
      }
      const extractedJvmDir = path.join(extractTmpRoot, directory);
      const { javaExecPath: extractedJavaExec } = javaLocation(
        path,
        extractedJvmDir,
        target.platform,
      );
      if (!(yield* exists(extractedJavaExec)))
        return yield* IntegratedServerError.make({
          message: "Extracted JVM is missing the Java executable",
        });
      yield* atomicReplaceDirectory(extractedJvmDir, jvmDir);
      report("Downloaded JVM");
      return location;
    }),
  );
}

function ensureSoulFireJar(
  version: string,
  jarName: string,
  jarPath: string,
  report: (message: string) => void,
  signal: AbortSignal,
  onRetained: () => void,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const checksumPath = `${jarPath}.sha256`;
      // A checksum saved after an earlier verified download lets SoulFire
      // start offline and without a GitHub API request.
      const existingChecksum = (yield* exists(jarPath))
        ? yield* sha256FileHex(jarPath)
        : null;
      const savedChecksum = yield* fs.readFileString(checksumPath).pipe(
        Effect.map((value) => value.trim().toLowerCase()),
        Effect.orElseSucceed(() => null),
      );
      if (existingChecksum !== null && existingChecksum === savedChecksum) {
        report("SoulFire already downloaded and verified");
        return;
      }
      report("Fetching SoulFire checksum metadata...");
      const expectedChecksum = (yield* fetchSoulFireJarChecksum(
        version,
        jarName,
      )).toLowerCase();
      if (existingChecksum === expectedChecksum) {
        yield* preparationStep(
          fs.writeFileString(checksumPath, expectedChecksum),
        );
        report("SoulFire already downloaded and verified");
        return;
      }
      const jarUrl = `https://github.com/soulfiremc-com/SoulFire/releases/download/${version}/${jarName}`;
      const tempJarPath = `${jarPath}.download`;
      yield* temporaryPath(tempJarPath);
      report("Fetching SoulFire data...");
      yield* downloadToFileEffect(
        jarUrl,
        tempJarPath,
        signal,
        (percent) => {
          report(`Downloading SoulFire... ${percent}%`);
        },
        fetch,
        { checksum: expectedChecksum, onRetained },
      );
      yield* verifyFileChecksum(tempJarPath, expectedChecksum, "SoulFire jar");
      // The download sits next to the jar, so the rename replaces it atomically.
      yield* renamePath(tempJarPath, jarPath);
      yield* preparationStep(
        fs.writeFileString(checksumPath, expectedChecksum),
      );
      report("Downloaded SoulFire");
    }),
  );
}

const fetchSoulFireJarChecksum = Effect.fn("fetchSoulFireJarChecksum")(
  function* (version: string, jarName: string) {
    const missingChecksum =
      "SoulFire release metadata did not include a checksum";
    const release = yield* fetchMetadata(
      `https://api.github.com/repos/soulfiremc-com/SoulFire/releases/tags/${version}`,
      SoulFireRelease,
      "Failed to fetch SoulFire release metadata",
      missingChecksum,
      { "User-Agent": "SoulFireClient" },
    );
    const asset = release.assets?.find((entry) => entry.name === jarName);
    const digest = asset?.digest?.replace(/^sha256:/u, "");
    if (!digest) {
      return yield* IntegratedServerError.make({ message: missingChecksum });
    }

    return digest;
  },
);

const verifyFileChecksum = Effect.fn("verifyFileChecksum")(function* (
  filePath: string,
  expectedChecksum: string,
  label: string,
) {
  const actualChecksum = yield* sha256FileHex(filePath);
  if (actualChecksum.toLowerCase() === expectedChecksum.toLowerCase())
    return undefined;
  return yield* IntegratedServerError.make({
    message: `${label} checksum verification failed`,
  });
});

/**
 * Hashes a file as it streams, so a large archive is not loaded into memory.
 * Interruption closes the file.
 */
function sha256FileHex(
  filePath: string,
): Effect.Effect<
  string,
  IntegratedServerPreparationError,
  FileSystem.FileSystem
> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const hash = createHash("sha256");
    yield* Stream.runForEach(fs.stream(filePath), (chunk) =>
      Effect.sync(() => {
        hash.update(chunk);
      }),
    );
    return hash.digest("hex");
  }).pipe(
    Effect.mapError((cause) =>
      IntegratedServerPreparationError.make({ cause }),
    ),
  );
}

// Each step changes files on disk, so the replacement is not cancelled midway.
function atomicReplaceDirectory(sourcePath: string, targetPath: string) {
  const replacementPath = `${targetPath}.tmp`;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      yield* removePath(replacementPath, true);
      yield* renamePath(sourcePath, replacementPath);
      yield* removePath(targetPath, true);
      yield* renamePath(replacementPath, targetPath);
    }),
  );
}

function createRootApiToken(
  secretKey: Uint8Array,
): Effect.Effect<string, IntegratedServerPreparationError, Mac.Mac> {
  return Effect.gen(function* () {
    const issuedAt = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const headerJson = yield* encodeJson({ alg: "HS256", typ: "JWT" });
    const claimsJson = yield* encodeJson({
      sub: ROOT_USER_UUID,
      iat: issuedAt,
      aud: ["api"],
    });
    const header = base64urlEncode(headerJson);
    const claims = base64urlEncode(claimsJson);
    const unsignedToken = `${header}.${claims}`;

    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, secretKey);
    const signature = yield* mac.sign(
      key,
      new TextEncoder().encode(unsignedToken),
    );
    return `${unsignedToken}.${base64urlEncodeBytes(signature)}`;
  }).pipe(
    Effect.mapError((cause) =>
      IntegratedServerPreparationError.make({ cause }),
    ),
  );
}

function base64urlEncode(value: string): string {
  return Buffer.from(value).toString("base64url");
}

function base64urlEncodeBytes(value: Uint8Array): string {
  return Buffer.from(value).toString("base64url");
}

function detectArchitecture(arch: NodeJS.Architecture): string {
  switch (arch) {
    case "x64": {
      return "x64";
    }
    case "ia32": {
      return "x32";
    }
    case "ppc64": {
      return "ppc64";
    }
    case "s390x": {
      return "s390x";
    }
    case "arm64": {
      return "aarch64";
    }
    case "arm": {
      return "arm";
    }
    case "riscv64": {
      return "riscv64";
    }
    case "loong64":
    case "mips":
    case "mipsel":
    default: {
      return "unknown";
    }
  }
}

function detectOs(platform: NodeJS.Platform): string {
  switch (platform) {
    case "linux": {
      return "linux";
    }
    case "win32": {
      return "windows";
    }
    case "darwin": {
      return "mac";
    }
    case "aix":
    case "android":
    case "cygwin":
    case "freebsd":
    case "haiku":
    case "netbsd":
    case "openbsd":
    case "sunos":
    default: {
      return "unknown";
    }
  }
}

/** Binds a free local port, then releases it for the Java process. */
const findRandomAvailablePort = Effect.callback<
  number,
  IntegratedServerError | IntegratedServerPreparationError
>((resume) => {
  const server = net.createServer();
  server.once("error", (cause) => {
    resume(Effect.fail(IntegratedServerPreparationError.make({ cause })));
  });
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    server.close(() => {
      resume(
        !address || typeof address === "string"
          ? Effect.fail(
              IntegratedServerError.make({
                message: "Failed to resolve an available port",
              }),
            )
          : Effect.succeed(address.port),
      );
    });
  });
  return Effect.sync(() => {
    server.close();
  });
});
