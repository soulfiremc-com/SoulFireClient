import { listPackage } from "@electron/asar";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, FileSystem, Path, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";

class PackageError extends TaggedFailure<
  PackageError,
  { readonly brand: unique symbol }
>()("PackageError", { message: Schema.String }) {}

// Vite bundles static imports. These modules load at runtime through
// createRequire, so the packaged app must be able to resolve them on disk.
const runtimePackages = [
  "adm-zip",
  "@xhayper/discord-rpc",
  "bonjour-service",
  "castv2-client",
];

const check = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const output = process.argv[2] ?? "release-artifacts";
  const files = yield* fs.readDirectory(output, { recursive: true });
  const archives = files.filter((file) => path.basename(file) === "app.asar");
  if (archives.length === 0)
    return yield* PackageError.make({
      message: `No app.asar found in ${output}`,
    });

  for (const archive of archives) {
    const entries = yield* Effect.try({
      try: () => listPackage(path.join(output, archive), { isPack: false }),
      catch: () => PackageError.make({ message: `Could not read ${archive}` }),
    });
    const paths = new Set(entries.map((name) => name.replaceAll("\\", "/")));
    for (const name of runtimePackages) {
      if (!paths.has(`/node_modules/${name}/package.json`))
        return yield* PackageError.make({
          message: `${archive} is missing ${name}`,
        });
    }

    // Check the packaged output, including files electron-builder adds
    // independently of the files list in package.json.
    for (const file of paths) {
      if (
        (file.startsWith("/dist/") && file.endsWith(".map")) ||
        file === "/node_modules/react" ||
        file === "/node_modules/effect"
      )
        return yield* PackageError.make({
          message: `Unexpected file in ${archive}: ${file}`,
        });
    }
    yield* Console.log(`Checked ${archive}`);
  }
  return undefined;
});

NodeRuntime.runMain(check.pipe(Effect.provide(NodeServices.layer)));
