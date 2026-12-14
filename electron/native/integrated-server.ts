import { spawn } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import type { App } from "electron";
import { Clock, DateTime, Effect, Schema, Semaphore } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import * as tar from "tar";
import { getAppLocalDataDir } from "./app-paths";
import { downloadToFileEffect } from "./integrated-server-download";
import {
  clearIntegratedServerPid,
  stopStaleIntegratedServer,
  writeIntegratedServerPid,
} from "./integrated-server-pid";
import { hasJarManifest } from "./jar-manifest";
import { findBlockedJvmArg } from "./jvm-args";
import {
  appendIntegratedLog,
  type IntegratedServerState,
  killIntegratedServerEffect,
  runIntegratedServerEffect,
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
    Effect.mapError(() =>
      IntegratedServerError.make({ message: errorMessage }),
    ),
    Effect.flatMap((response) =>
      Effect.mapError(response.json, (cause) =>
        IntegratedServerPreparationError.make({ cause }),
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

/** Runs a Promise step without cancelling it midway, such as a file write. */
const preparationStep = <A>(operation: () => Promise<A>) =>
  Effect.uninterruptible(
    Effect.tryPromise({
      try: operation,
      catch: (cause) => IntegratedServerPreparationError.make({ cause }),
    }),
  );

function temporaryPath(filePath: string, recursive = false) {
  const remove = Effect.promise(() => rm(filePath, { force: true, recursive }));
  return Effect.acquireRelease(remove, () => remove);
}

const exists = (targetPath: string) =>
  Effect.promise(() =>
    stat(targetPath).then(
      () => true,
      () => false,
    ),
  );

const ROOT_USER_UUID = "00000000-0000-0000-0000-000000000000";

// An empty entry in a library search path means the current directory, which
// for Java is the writable data directory. Only keep real entries.
function libraryPath(javaHomeDir: string, parent: string | undefined) {
  return [
    path.join(javaHomeDir, "lib"),
    path.join(javaHomeDir, "lib", "server"),
    ...(parent ?? "").split(path.delimiter),
  ]
    .filter((entry) => entry !== "")
    .join(path.delimiter);
}

export function integratedServerEnvironment(
  javaHomeDir: string,
  parentEnvironment: NodeJS.ProcessEnv,
) {
  return {
    ...parentEnvironment,
    JAVA_HOME: javaHomeDir,
    LD_LIBRARY_PATH: libraryPath(
      javaHomeDir,
      parentEnvironment["LD_LIBRARY_PATH"],
    ),
    DYLD_LIBRARY_PATH: libraryPath(
      javaHomeDir,
      parentEnvironment["DYLD_LIBRARY_PATH"],
    ),
  };
}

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
  const versionPath = path.join(
    app.getAppPath(),
    "soulfire-server-version.txt",
  );
  // Fall back when the version file is missing, unreadable or empty.
  const contents = yield* Effect.promise(() =>
    readFile(versionPath, "utf8").then(
      (value) => value,
      () => "",
    ),
  );
  const version = contents.trim();
  return version.length > 0 ? version : fallbackVersion;
});

export function getSoulFireServerVersion(
  app: App,
  fallbackVersion: string,
): Promise<string> {
  return runIntegratedServerEffect(soulFireServerVersion(app, fallbackVersion));
}

/** Stops the integrated server, then deletes the downloaded JVM and jars. */
export function resetIntegratedData(
  app: App,
  state: IntegratedServerState,
): Promise<void> {
  const appLocalDataDir = getAppLocalDataDir(app);
  return runIntegratedServerEffect(
    killIntegratedServerEffect(state).pipe(
      Effect.andThen(
        preparationStep(() =>
          rm(path.join(appLocalDataDir, "jvm-25"), {
            force: true,
            recursive: true,
          }),
        ),
      ),
      Effect.andThen(
        preparationStep(() =>
          rm(path.join(appLocalDataDir, "jars"), {
            force: true,
            recursive: true,
          }),
        ),
      ),
    ),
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
  const report = (message: string) => {
    if (!signal.aborted) appendIntegratedLog(state, message);
  };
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
  const appLocalDataDir = getAppLocalDataDir(app);
  yield* preparationStep(() => mkdir(appLocalDataDir, { recursive: true }));

  const jvmDir = path.join(appLocalDataDir, "jvm-25");
  state.diagnostics.dataDirectory =
    jarSource.type === "custom"
      ? path.join(appLocalDataDir, "soulfire-custom", jarSource.jarId)
      : path.join(appLocalDataDir, "soulfire");
  yield* ensureJvm(jvmDir, report, signal);

  const { jarPath: soulFireJarPath, runDir: soulFireRunDir } =
    yield* resolveSoulFireJar(
      app,
      appLocalDataDir,
      serverVersion,
      jarSource,
      report,
      signal,
    );
  yield* preparationStep(() => mkdir(soulFireRunDir, { recursive: true }));

  const javaHomeDir = getJavaHomeDir(jvmDir);
  const javaExecPath = path.join(javaHomeDir, "bin", getJavaExecutableName());
  const availablePort = yield* findRandomAvailablePort;

  // A Java process from a crashed session would share the data directory.
  const pidFilePath = path.join(appLocalDataDir, "integrated-server.pid");
  yield* preparationStep(() => stopStaleIntegratedServer(pidFilePath, report));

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
  yield* waitForIntegratedServerReady(state, () => {
    const child = spawn(
      javaExecPath,
      [
        // Match Minecraft's JVM defaults, including saved argument presets.
        "-XX:StackShadowPages=32",
        "--add-exports=java.base/jdk.internal.misc=ALL-UNNAMED",
        "-XX:+UseStringDeduplication",
        ...(process.platform === "darwin" ? ["-XstartOnFirstThread"] : []),
        ...jvmArgs,
        ...(forceSoftwareRendering ? ["-Dsf.vulkan.software=true"] : []),
        `-Dsf.grpc.port=${availablePort}`,
        "-jar",
        soulFireJarPath,
      ],
      {
        cwd: soulFireRunDir,
        env: integratedServerEnvironment(javaHomeDir, process.env),
        stdio: "pipe",
        windowsHide: true,
      },
    );
    const { pid } = child;
    if (pid !== undefined) {
      // The record runs beside startup. The process is tracked for cleanup
      // as soon as this function returns.
      const recorded = writeIntegratedServerPid(pidFilePath, {
        pid,
        jarPath: soulFireJarPath,
        startedAt,
      }).catch((error: unknown) => {
        report(`Could not record the Java process ID: ${String(error)}`);
      });
      child.once("close", () => {
        void recorded
          .then(() => clearIntegratedServerPid(pidFilePath, pid))
          .catch(() => {});
      });
    }
    return child;
  });

  const secretKey = yield* preparationStep(() =>
    readFile(path.join(soulFireRunDir, "secret-key.bin")),
  );
  const token = yield* createRootApiToken(secretKey);
  return `http://127.0.0.1:${availablePort}\n${token}`;
});

export function runIntegratedServer(
  app: App,
  state: IntegratedServerState,
  jvmArgs: string[],
  jarSource: IntegratedServerJarSource,
  fallbackVersion: string,
  forceSoftwareRendering = false,
): Promise<string | null> {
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
  return runIntegratedServerEffect(
    startIntegratedOperation(state, prepare).pipe(
      // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This IPC entry point is the only startup path that makes HTTP requests.
      Effect.provide(FetchHttpClient.layer),
    ),
  );
}

export function listCustomSoulFireServerJars(
  app: App,
): Promise<CustomSoulFireServerJar[]> {
  return runIntegratedServerEffect(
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

const importCustomJar = Effect.fn("importCustomJar")(function* (
  app: App,
  sourcePath: string,
) {
  if (path.extname(sourcePath).toLowerCase() !== ".jar") {
    return yield* IntegratedServerError.make({
      message: "Custom SoulFire server file must be a jar",
    });
  }
  const fileStat = yield* preparationStep(() => stat(sourcePath));
  if (!fileStat.isFile()) {
    return yield* IntegratedServerError.make({
      message: "Custom SoulFire server jar path is not a file",
    });
  }

  const customJarsDir = getCustomJarsDir(app);
  yield* preparationStep(() => mkdir(customJarsDir, { recursive: true }));
  // Check and hash the copy, so a source that changes during import cannot
  // be stored under a hash that does not match its content.
  const temporaryJarPath = path.join(
    customJarsDir,
    `import-${randomUUID()}.jar.tmp`,
  );
  yield* temporaryPath(temporaryJarPath);
  yield* preparationStep(() => copyFile(sourcePath, temporaryJarPath));
  const hasManifest = yield* Effect.promise(() =>
    hasJarManifest(temporaryJarPath).catch(() => false),
  );
  if (!hasManifest) {
    return yield* IntegratedServerError.make({
      message:
        "Custom SoulFire server jar is not a valid jar file with a manifest",
    });
  }
  const sha256 = yield* sha256FileHex(temporaryJarPath);
  const { size } = yield* preparationStep(() => stat(temporaryJarPath));
  const jarPath = customJarPath(app, sha256);
  // A running server can lock the existing jar on Windows, so keep a
  // matching copy instead of replacing it.
  const existingSha256 = (yield* exists(jarPath))
    ? yield* sha256FileHex(jarPath).pipe(Effect.orElseSucceed(() => null))
    : null;
  if (existingSha256 !== sha256)
    yield* preparationStep(() => rename(temporaryJarPath, jarPath));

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

export function importCustomSoulFireServerJar(
  app: App,
  sourcePath: string,
): Promise<CustomSoulFireServerJar> {
  return runIntegratedServerEffect(importCustomJar(app, sourcePath));
}

export function removeCustomSoulFireServerJar(
  app: App,
  jarId: string,
): Promise<void> {
  return runIntegratedServerEffect(
    updateCustomJarIndex(app, (jars) =>
      (CUSTOM_JAR_ID.test(jarId)
        ? preparationStep(() => rm(customJarPath(app, jarId), { force: true }))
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
) {
  return Effect.gen(function* () {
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
    yield* preparationStep(() => mkdir(jarsDir, { recursive: true }));

    const soulFireJarName = `SoulFireDedicated-${serverVersion}.jar`;
    const soulFireJarPath = path.join(jarsDir, soulFireJarName);
    yield* ensureSoulFireJar(
      serverVersion,
      soulFireJarName,
      soulFireJarPath,
      report,
      signal,
    );

    return {
      jarPath: soulFireJarPath,
      runDir: path.join(appLocalDataDir, "soulfire"),
    };
  });
}

function getCustomJarsDir(app: App): string {
  return path.join(getAppLocalDataDir(app), "custom-jars");
}

function customJarPath(app: App, sha256: string): string {
  return path.join(getCustomJarsDir(app), `${sha256}.jar`);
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

const customJarIndexLock = Semaphore.makeUnsafe(1);

/**
 * Runs one read or update of the custom jar index at a time. The update
 * returns the new jar list, or null to leave the file unchanged.
 */
function updateCustomJarIndex<A, E>(
  app: App,
  update: (
    jars: CustomSoulFireServerJar[],
  ) => Effect.Effect<{ jars: CustomSoulFireServerJar[] | null; result: A }, E>,
): Effect.Effect<A, E | IntegratedServerPreparationError> {
  return Effect.gen(function* () {
    const indexPath = path.join(getCustomJarsDir(app), "index.json");
    const current = yield* readCustomJarIndex(app);
    const { jars, result } = yield* update(current);
    if (jars !== null) {
      yield* preparationStep(() =>
        mkdir(path.dirname(indexPath), { recursive: true }),
      );
      const temporary = `${indexPath}.tmp`;
      const index = yield* encodeJarIndex({ jars }).pipe(Effect.orDie);
      yield* preparationStep(() => writeFile(temporary, `${index}\n`, "utf8"));
      yield* preparationStep(() => rename(temporary, indexPath));
    }
    return result;
  }).pipe(customJarIndexLock.withPermits(1));
}

function readCustomJarIndex(
  app: App,
): Effect.Effect<CustomSoulFireServerJar[], IntegratedServerPreparationError> {
  return Effect.gen(function* () {
    const indexPath = path.join(getCustomJarsDir(app), "index.json");
    const contents = yield* Effect.tryPromise({
      try: () => readFile(indexPath, "utf8"),
      catch: (cause) => IntegratedServerPreparationError.make({ cause }),
    }).pipe(
      Effect.catchIf(
        ({ cause }) =>
          cause instanceof Error && "code" in cause && cause.code === "ENOENT",
        () => Effect.succeed(null),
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
            path: customJarPath(app, jar.id),
            sha256: jar.sha256,
            size: jar.size,
          })),
      ),
      // Keep the damaged file for recovery and start with an empty list.
      Effect.catch(() =>
        preparationStep(() => rename(indexPath, `${indexPath}.invalid`)).pipe(
          Effect.as([]),
        ),
      ),
    );
  });
}

function ensureJvm(
  jvmDir: string,
  report: (message: string) => void,
  signal: AbortSignal,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      if (
        yield* exists(
          path.join(getJavaHomeDir(jvmDir), "bin", getJavaExecutableName()),
        )
      ) {
        report("JVM detected");
        return undefined;
      }
      const jvmUrl = `https://api.adoptium.net/v3/assets/latest/25/hotspot?architecture=${detectArchitecture()}&image_type=jre&os=${detectOs()}&vendor=eclipse`;
      report("Fetching JVM data...");
      const metadata = yield* fetchMetadata(
        jvmUrl,
        JvmMetadata,
        "Failed to fetch JVM metadata",
        "JVM metadata was incomplete",
      );
      const release = metadata[0];
      const checksum = release?.binary?.package?.checksum;
      const downloadUrl = release?.binary?.package?.link;
      const releaseName = release?.release_name;
      if (!checksum || !downloadUrl || !releaseName)
        return yield* IntegratedServerError.make({
          message: "JVM metadata was incomplete",
        });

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
      );
      yield* verifyFileChecksum(archiveTmpPath, checksum, "JVM");
      report("Extracting JVM...");
      yield* preparationStep(() => mkdir(extractTmpRoot, { recursive: true }));
      if (downloadUrl.endsWith(".zip")) {
        // Read the archive without blocking the main process. adm-zip
        // inflates entries asynchronously.
        const archive = yield* preparationStep(() => readFile(archiveTmpPath));
        yield* preparationStep(() =>
          new AdmZip(archive).extractAllToAsync(extractTmpRoot, true),
        );
      } else if (downloadUrl.endsWith(".tar.gz")) {
        yield* preparationStep(() =>
          tar.x({ cwd: extractTmpRoot, file: archiveTmpPath }),
        );
      } else {
        return yield* IntegratedServerError.make({
          message: "Unsupported JVM archive type",
        });
      }
      const extractedJvmDir = path.join(extractTmpRoot, `${releaseName}-jre`);
      const extractedJavaExec = path.join(
        getJavaHomeDir(extractedJvmDir),
        "bin",
        getJavaExecutableName(),
      );
      if (!(yield* exists(extractedJavaExec)))
        return yield* IntegratedServerError.make({
          message: "Extracted JVM is missing the Java executable",
        });
      yield* atomicReplaceDirectory(extractedJvmDir, jvmDir);
      report("Downloaded JVM");
      return undefined;
    }),
  );
}

function ensureSoulFireJar(
  version: string,
  jarName: string,
  jarPath: string,
  report: (message: string) => void,
  signal: AbortSignal,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const checksumPath = `${jarPath}.sha256`;
      // A checksum saved after an earlier verified download lets SoulFire
      // start offline and without a GitHub API request.
      const existingChecksum = (yield* exists(jarPath))
        ? yield* sha256FileHex(jarPath)
        : null;
      const savedChecksum = yield* Effect.promise(() =>
        readFile(checksumPath, "utf8").then(
          (value) => value.trim().toLowerCase(),
          () => null,
        ),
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
        yield* preparationStep(() => writeFile(checksumPath, expectedChecksum));
        report("SoulFire already downloaded and verified");
        return;
      }
      const jarUrl = `https://github.com/soulfiremc-com/SoulFire/releases/download/${version}/${jarName}`;
      const tempJarPath = `${jarPath}.download`;
      yield* temporaryPath(tempJarPath);
      report("Fetching SoulFire data...");
      yield* downloadToFileEffect(jarUrl, tempJarPath, signal, (percent) => {
        report(`Downloading SoulFire... ${percent}%`);
      });
      yield* verifyFileChecksum(tempJarPath, expectedChecksum, "SoulFire jar");
      // The download sits next to the jar, so the rename replaces it atomically.
      yield* preparationStep(() => rename(tempJarPath, jarPath));
      yield* preparationStep(() => writeFile(checksumPath, expectedChecksum));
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

/** Hashes a file. Interruption closes the read stream. */
function sha256FileHex(
  filePath: string,
): Effect.Effect<string, IntegratedServerPreparationError> {
  return Effect.callback((resume) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => {
      hash.update(chunk);
    });
    stream.once("end", () => {
      resume(Effect.succeed(hash.digest("hex")));
    });
    stream.once("error", (cause) => {
      resume(Effect.fail(IntegratedServerPreparationError.make({ cause })));
    });
    return Effect.sync(() => {
      stream.destroy();
    });
  });
}

// Each step changes files on disk, so the replacement is not cancelled midway.
function atomicReplaceDirectory(sourcePath: string, targetPath: string) {
  const replacementPath = `${targetPath}.tmp`;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      yield* preparationStep(() =>
        rm(replacementPath, { force: true, recursive: true }),
      );
      yield* preparationStep(() => rename(sourcePath, replacementPath));
      yield* preparationStep(() =>
        rm(targetPath, { force: true, recursive: true }),
      );
      yield* preparationStep(() => rename(replacementPath, targetPath));
    }),
  );
}

function createRootApiToken(secretKey: Buffer): Effect.Effect<string> {
  // Plain JSON objects always encode, so a failure is a defect.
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
    const signature = createHmac("sha256", secretKey)
      .update(unsignedToken)
      .digest("base64url");
    return `${unsignedToken}.${signature}`;
  }).pipe(Effect.orDie);
}

function base64urlEncode(value: string): string {
  return Buffer.from(value).toString("base64url");
}

function detectArchitecture(): string {
  switch (process.arch) {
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

function detectOs(): string {
  switch (process.platform) {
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

function getJavaExecutableName(): string {
  return process.platform === "win32" ? "java.exe" : "java";
}

function getJavaHomeDir(baseDir: string): string {
  if (process.platform === "darwin") {
    return path.join(baseDir, "Contents", "Home");
  }
  return baseDir;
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
