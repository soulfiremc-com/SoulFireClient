import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { appBuilderPath } from "app-builder-bin";
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Schema,
  Stream,
} from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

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

const BlockMapInfo = Schema.fromJsonString(
  Schema.Struct({
    size: Schema.Finite,
    sha512: Schema.String,
  }),
);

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

const findSingleTopLevelFile = Effect.fn("findSingleTopLevelFile")(function* (
  directory: string,
  matcher: (name: string) => boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const matches = (yield* fs.readDirectoryEntries(directory))
    .filter((entry) => entry.type === "File" && matcher(entry.name))
    .map((entry) => path.join(directory, entry.name));

  const [match] = matches;
  if (matches.length !== 1 || match === undefined) {
    return yield* ReleaseError.make({
      message: `Expected exactly one matching file in ${directory}, found ${matches.length}`,
    });
  }

  return match;
});

/** Runs a program like `execFileSync`: stdout is returned, stderr goes to the terminal. */
const execFile = Effect.fn("execFile")(function* (
  file: string,
  args: string[],
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make(file, args, { stdin: "ignore", stderr: "inherit" }),
  );
  const [stdout, code] = yield* Effect.all(
    [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
    { concurrency: "unbounded" },
  );
  if (code !== 0) {
    return yield* ReleaseError.make({
      message: `Command failed: ${[file, ...args].join(" ")}`,
    });
  }
  return stdout;
}, Effect.scoped);

function updateBlockMapSize(
  metadata: string,
  installerSize: number,
  blockMapSize: number,
): string {
  if (/^\s+blockMapSize:\s*\d+$/mu.test(metadata)) {
    return metadata.replace(
      /^(\s+blockMapSize:\s*)\d+$/mu,
      `$1${blockMapSize}`,
    );
  }

  const updatedMetadata = metadata.replace(
    /^(\s+)size:\s*\d+$/mu,
    `$1size: ${installerSize}\n$1blockMapSize: ${blockMapSize}`,
  );
  if (updatedMetadata === metadata) {
    throw new Error("Could not insert blockMapSize into updater metadata");
  }

  return updatedMetadata;
}

const refresh = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const releaseArtifactsDir = path.resolve(
    process.argv[2] ?? "release-artifacts",
  );
  const signedInstallerPath = yield* findSingleTopLevelFile(
    releaseArtifactsDir,
    (name) => name.endsWith(".exe"),
  );
  const signedInstallerName = path.basename(signedInstallerPath);
  const blockMapPath = `${signedInstallerPath}.blockmap`;
  const blockMapOutput = yield* execFile(appBuilderPath, [
    "blockmap",
    "--input",
    signedInstallerPath,
    "--output",
    blockMapPath,
  ]);
  const signedInstallerInfo = yield* Schema.decodeEffect(BlockMapInfo)(
    blockMapOutput,
  ).pipe(
    Effect.mapError(() =>
      ReleaseError.make({
        message: "app-builder returned invalid blockmap metadata",
      }),
    ),
    Effect.filterOrFail(
      (info) => Number.isSafeInteger(info.size),
      () =>
        ReleaseError.make({
          message: "app-builder returned invalid blockmap metadata",
        }),
    ),
  );
  const blockMapSize = Number((yield* fs.stat(blockMapPath)).size);
  const metadataFiles = (yield* listFilesRecursive(releaseArtifactsDir)).filter(
    (filePath) => /\.(ya?ml)$/iu.test(filePath),
  );

  let updatedMetadataFiles = 0;
  for (const metadataFile of metadataFiles) {
    const metadata = yield* fs.readFileString(metadataFile);
    if (!metadata.includes(signedInstallerName)) {
      continue;
    }

    const updatedMetadata = (yield* check(() =>
      updateBlockMapSize(metadata, signedInstallerInfo.size, blockMapSize),
    ))
      .replaceAll(/^(\s*sha512:\s*).+$/gmu, `$1${signedInstallerInfo.sha512}`)
      .replaceAll(/^(\s*size:\s*)\d+$/gmu, `$1${signedInstallerInfo.size}`);

    yield* fs.writeFileString(metadataFile, updatedMetadata);
    updatedMetadataFiles += 1;
  }

  if (updatedMetadataFiles === 0) {
    return yield* ReleaseError.make({
      message: `No Electron updater metadata referenced ${signedInstallerName}`,
    });
  }
  return undefined;
});

NodeRuntime.runMain(refresh.pipe(Effect.provide(NodeServices.layer)));
