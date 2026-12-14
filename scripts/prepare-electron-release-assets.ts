import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  Console,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { parse, stringify } from "yaml";

/** A release step failed. The message says which input was wrong. */
class ReleaseError extends TaggedFailure<
  ReleaseError,
  { readonly brand: unique symbol }
>()("ReleaseError", { message: Schema.String }) {}

/** Runs a synchronous check that throws, and keeps its message. */
const check = <A>(evaluate: () => A) =>
  Effect.try({
    try: evaluate,
    catch: (cause) =>
      ReleaseError.make({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });

const githubReleaseDownloadBaseUrl =
  "https://github.com/soulfiremc-com/SoulFireClient/releases/download";

const electronUpdaterMetadataNames = new Set([
  "builder-debug.yml",
  "latest.yml",
  "latest-mac.yml",
  "latest-linux.yml",
  "latest-linux-arm64.yml",
]);
const assetNames = new Set<string>();

// Keep every other field so the rewritten metadata matches electron-builder's.
const UnknownFields = Schema.Record(Schema.String, Schema.Unknown);
const UpdateInfoSchema = Schema.StructWithRest(
  Schema.Struct({ files: Schema.Array(Schema.Unknown) }),
  [UnknownFields],
);
type UpdateInfo = typeof UpdateInfoSchema.Type;
const isUpdateInfo = Schema.is(UpdateInfoSchema);
const UpdateFileInfo = Schema.StructWithRest(
  Schema.Struct({ url: Schema.NonEmptyString }),
  [UnknownFields],
);
const isUpdateFileInfo = Schema.is(UpdateFileInfo);

/** Lists the files below a directory. Symbolic links are skipped. */
const listFilesRecursive = Effect.fn("listFilesRecursive")(function* (
  directory: string,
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
      entries.push(...(yield* listFilesRecursive(entryPath)));
    } else if (entry.type === "File") {
      entries.push(entryPath);
    }
  }
  return entries;
});

function findMetadataFiles(
  path: Path.Path,
  artifacts: readonly string[],
  metadataName: string,
  platformDirectoryPrefix: string,
): string[] {
  const files = artifacts
    .filter((filePath) => path.basename(filePath) === metadataName)
    .filter((filePath) =>
      path.basename(path.dirname(filePath)).startsWith(platformDirectoryPrefix),
    )
    .toSorted();

  if (files.length === 0) {
    throw new Error(
      `No ${metadataName} files found for ${platformDirectoryPrefix}`,
    );
  }

  return files;
}

function findLinuxMetadataFiles(
  path: Path.Path,
  artifacts: readonly string[],
): string[] {
  const files = artifacts
    .filter((filePath) =>
      /^latest-linux(?:-.+)?\.yml$/u.test(path.basename(filePath)),
    )
    .filter((filePath) =>
      path.basename(path.dirname(filePath)).startsWith("linux-"),
    )
    .toSorted();

  if (files.length === 0) {
    throw new Error("No Linux electron-updater metadata files found");
  }

  return files;
}

const copyAsset = Effect.fn("copyAsset")(function* (
  releaseUploadDir: string,
  sourceFile: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const assetName = path.basename(sourceFile);
  if (assetNames.has(assetName)) {
    return yield* ReleaseError.make({
      message: `Duplicate release asset name: ${assetName}`,
    });
  }

  yield* fs.copyFile(sourceFile, path.join(releaseUploadDir, assetName));
  assetNames.add(assetName);
  return undefined;
});

function isAbsoluteUrl(value: string): boolean {
  return URL.canParse(value);
}

function toGitHubReleaseAssetUrl(
  releaseVersion: string,
  assetPath: string,
): string {
  if (isAbsoluteUrl(assetPath)) {
    return assetPath;
  }

  // A relative URL path always uses "/" as its separator.
  const assetName = assetPath.replace(/\/+$/u, "").split("/").at(-1) ?? "";
  return `${githubReleaseDownloadBaseUrl}/${encodeURIComponent(releaseVersion)}/${encodeURIComponent(assetName)}`;
}

const readUpdateInfo = Effect.fn("readUpdateInfo")(function* (
  sourceFile: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(sourceFile);
  const updateInfo: unknown = parse(text);
  if (!isUpdateInfo(updateInfo)) {
    return yield* ReleaseError.make({
      message: `Invalid electron-updater metadata in ${sourceFile}`,
    });
  }

  return updateInfo;
});

function normalizeUpdateInfoUrls(
  updateInfo: UpdateInfo,
  sourceFile: string,
): UpdateInfo {
  const { version } = updateInfo;
  if (typeof version !== "string" || version.length === 0) {
    throw new Error(`Invalid release version in ${sourceFile}`);
  }

  const files = updateInfo.files.map((fileInfo) => {
    if (!isUpdateFileInfo(fileInfo)) {
      throw new Error(`Invalid updater file entry in ${sourceFile}`);
    }

    return {
      ...fileInfo,
      url: toGitHubReleaseAssetUrl(version, fileInfo.url),
    };
  });

  return {
    ...updateInfo,
    files,
    ...(typeof updateInfo["path"] === "string"
      ? {
          path: toGitHubReleaseAssetUrl(version, updateInfo["path"]),
        }
      : {}),
  };
}

const writeUpdateInfoAsset = Effect.fn("writeUpdateInfoAsset")(function* (
  releaseUploadDir: string,
  outputName: string,
  updateInfo: UpdateInfo,
  sourceFile: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (assetNames.has(outputName)) {
    return yield* ReleaseError.make({
      message: `Duplicate release asset name: ${outputName}`,
    });
  }

  const normalized = yield* check(() =>
    normalizeUpdateInfoUrls(updateInfo, sourceFile),
  );
  yield* fs.writeFileString(
    path.join(releaseUploadDir, outputName),
    stringify(normalized, { lineWidth: 0 }),
  );
  assetNames.add(outputName);
  return undefined;
});

const copyUpdateInfoAsset = Effect.fn("copyUpdateInfoAsset")(function* (
  releaseUploadDir: string,
  sourceFile: string,
) {
  const path = yield* Path.Path;
  const updateInfo = yield* readUpdateInfo(sourceFile);
  yield* writeUpdateInfoAsset(
    releaseUploadDir,
    path.basename(sourceFile),
    updateInfo,
    sourceFile,
  );
});

const mergeUpdateInfo = Effect.fn("mergeUpdateInfo")(function* (
  releaseUploadDir: string,
  outputName: string,
  sourceFiles: string[],
) {
  const updateInfos = yield* Effect.forEach(sourceFiles, readUpdateInfo, {
    concurrency: 1,
  });
  const [baseUpdateInfo] = updateInfos;
  if (baseUpdateInfo === undefined) {
    return yield* ReleaseError.make({
      message: `No ${outputName} metadata to merge`,
    });
  }
  const version = baseUpdateInfo["version"];

  for (const updateInfo of updateInfos) {
    if (updateInfo["version"] !== version) {
      return yield* ReleaseError.make({
        message: `Cannot merge ${outputName} metadata with mismatched versions`,
      });
    }
  }

  const files = updateInfos.flatMap((updateInfo) => updateInfo.files);
  const mergedUpdateInfo = {
    ...baseUpdateInfo,
    files,
  };

  return yield* writeUpdateInfoAsset(
    releaseUploadDir,
    outputName,
    mergedUpdateInfo,
    outputName,
  );
});

const prepare = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const releaseArtifactsDir = path.resolve(
    process.argv[2] ?? "release-artifacts",
  );
  const releaseUploadDir = path.resolve(process.argv[3] ?? "release-upload");

  yield* fs.remove(releaseUploadDir, { force: true, recursive: true });
  yield* fs.makeDirectory(releaseUploadDir, { recursive: true });

  const artifacts = yield* listFilesRecursive(releaseArtifactsDir);
  for (const filePath of artifacts) {
    if (electronUpdaterMetadataNames.has(path.basename(filePath))) {
      continue;
    }

    yield* copyAsset(releaseUploadDir, filePath);
  }

  const windowsMetadata = yield* check(() =>
    findMetadataFiles(path, artifacts, "latest.yml", "windows-"),
  );
  yield* mergeUpdateInfo(releaseUploadDir, "latest.yml", windowsMetadata);
  const macMetadata = yield* check(() =>
    findMetadataFiles(path, artifacts, "latest-mac.yml", "macos-"),
  );
  yield* mergeUpdateInfo(releaseUploadDir, "latest-mac.yml", macMetadata);
  const linuxMetadata = yield* check(() =>
    findLinuxMetadataFiles(path, artifacts),
  );
  for (const linuxMetadataFile of linuxMetadata) {
    yield* copyUpdateInfoAsset(releaseUploadDir, linuxMetadataFile);
  }

  yield* Console.log("Prepared release assets:");
  for (const assetName of [...assetNames].toSorted(compareStrings)) {
    yield* Console.log(assetName);
  }
});

NodeRuntime.runMain(prepare.pipe(Effect.provide(NodeServices.layer)));

// Matches the default sort order, which compares UTF-16 code units.
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
