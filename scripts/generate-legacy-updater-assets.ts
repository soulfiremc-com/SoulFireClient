import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DateTime,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Record as Rec,
  Schema,
} from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { stringifyJson } from "../src/lib/json.ts";

/** A release step failed. The message says which input was wrong. */
class ReleaseError extends TaggedFailure<
  ReleaseError,
  { readonly brand: unique symbol }
>()("ReleaseError", { message: Schema.String }) {}

const inherit = {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
} as const;

/** Runs a command with the terminal attached, and fails unless it exits with 0. */
const run = Effect.fn("run")(function* (command: string, args: string[]) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const code = yield* spawner.exitCode(
    ChildProcess.make(command, args, inherit),
  );
  if (code !== 0) {
    return yield* ReleaseError.make({
      message: `Command failed: ${[command, ...args].join(" ")}`,
    });
  }
  return undefined;
});

/** Lists the files or directories below a directory. Symbolic links are skipped. */
const listRecursive = Effect.fn("listRecursive")(function* (
  directory: string,
  type: "File" | "Directory",
): Effect.fn.Return<
  string[],
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries: string[] = [];
  for (const entry of yield* fs.readDirectoryEntries(directory)) {
    const entryPath = path.join(directory, entry.name);
    if (entry.type === "Directory") {
      if (type === "Directory") entries.push(entryPath);
      entries.push(...(yield* listRecursive(entryPath, type)));
    } else if (entry.type === "File" && type === "File") {
      entries.push(entryPath);
    }
  }
  return entries;
});

const findSingleFile = Effect.fn("findSingleFile")(function* (
  directory: string,
  matcher: (name: string) => boolean,
) {
  const path = yield* Path.Path;
  const matches = (yield* listRecursive(directory, "File")).filter((filePath) =>
    matcher(path.basename(filePath)),
  );

  const [match] = matches;
  if (matches.length !== 1 || match === undefined) {
    return yield* ReleaseError.make({
      message: `Expected exactly one matching file in ${directory}, found ${matches.length}`,
    });
  }

  return match;
});

function isNestedInAppBundle(
  path: Path.Path,
  directory: string,
  appBundlePath: string,
): boolean {
  const relativeParentPath = path.relative(
    directory,
    path.dirname(appBundlePath),
  );
  if (relativeParentPath === "") {
    return false;
  }

  return relativeParentPath
    .split(path.sep)
    .some((segment) => segment.endsWith(".app"));
}

/** Packs the app bundle of a macOS zip as a tarball. The extraction is removed afterwards. */
const createMacUpdaterArchive = Effect.fn("createMacUpdaterArchive")(function* (
  releaseArtifactsDir: string,
  zipPath: string,
  outputName: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const extractionDir = yield* fs.makeTempDirectoryScoped({
    prefix: "sf-updater-mac-",
  });

  yield* run("unzip", ["-q", zipPath, "-d", extractionDir]);

  const appBundles = (yield* listRecursive(extractionDir, "Directory")).filter(
    (candidate) => candidate.endsWith(".app"),
  );
  const topLevelAppBundles = appBundles.filter(
    (candidate) => !isNestedInAppBundle(path, extractionDir, candidate),
  );
  const [appBundle] = topLevelAppBundles;
  if (topLevelAppBundles.length !== 1 || appBundle === undefined) {
    return yield* ReleaseError.make({
      message: `Expected exactly one top-level .app bundle in ${zipPath}, found ${topLevelAppBundles.length}`,
    });
  }

  const outputPath = path.join(releaseArtifactsDir, outputName);
  yield* run("tar", [
    "-czf",
    outputPath,
    "-C",
    path.dirname(appBundle),
    path.basename(appBundle),
  ]);
  return outputPath;
}, Effect.scoped);

/** Signs a file with the Tauri signer, which reads its key from the environment. */
const signArtifact = Effect.fn("signArtifact")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* run("bunx", ["@tauri-apps/cli@2.10.0", "signer", "sign", filePath]);
  return (yield* fs.readFileString(`${filePath}.sig`)).trim();
});

const generate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const releaseArtifactsDir = path.resolve(
    process.argv[2] ?? "release-artifacts",
  );
  const releaseVersion = process.argv[3];
  if (!releaseVersion) {
    return yield* ReleaseError.make({
      message: "Release version argument is required",
    });
  }

  const macX64Zip = yield* findSingleFile(
    path.join(releaseArtifactsDir, "macos-x64"),
    (name) => name.endsWith(".zip"),
  );
  const macArm64Zip = yield* findSingleFile(
    path.join(releaseArtifactsDir, "macos-arm64"),
    (name) => name.endsWith(".zip"),
  );
  const artifactMap = {
    "windows-x86_64": yield* findSingleFile(
      path.join(releaseArtifactsDir, "windows-x64"),
      (name) => name.endsWith(".exe"),
    ),
    "windows-aarch64": yield* findSingleFile(
      path.join(releaseArtifactsDir, "windows-arm64"),
      (name) => name.endsWith(".exe"),
    ),
    "linux-x86_64": yield* findSingleFile(
      path.join(releaseArtifactsDir, "linux-x64"),
      (name) => name.endsWith(".AppImage"),
    ),
    "linux-aarch64": yield* findSingleFile(
      path.join(releaseArtifactsDir, "linux-arm64"),
      (name) => name.endsWith(".AppImage"),
    ),
    "darwin-x86_64": yield* createMacUpdaterArchive(
      releaseArtifactsDir,
      macX64Zip,
      `SoulFire-${releaseVersion}-x64.app.tar.gz`,
    ),
    "darwin-aarch64": yield* createMacUpdaterArchive(
      releaseArtifactsDir,
      macArm64Zip,
      `SoulFire-${releaseVersion}-arm64.app.tar.gz`,
    ),
  };

  const platforms: Record<string, { signature: string; url: string }> = {};
  for (const [target, filePath] of Rec.toEntries(artifactMap)) {
    platforms[target] = {
      signature: yield* signArtifact(filePath),
      url: `https://github.com/soulfiremc-com/SoulFireClient/releases/download/${releaseVersion}/${path.basename(filePath)}`,
    };
  }

  const now = yield* DateTime.now;
  const latestManifest = {
    version: releaseVersion,
    notes: "See the assets to download this version and install.",
    pub_date: DateTime.formatIso(now),
    platforms,
  };

  yield* fs.writeFileString(
    path.join(releaseArtifactsDir, "latest.json"),
    stringifyJson(latestManifest, { indent: true }),
  );

  for (const filePath of Rec.values(artifactMap)) {
    yield* fs.remove(`${filePath}.sig`, { force: true });
  }
  return undefined;
});

NodeRuntime.runMain(generate.pipe(Effect.provide(NodeServices.layer)));
