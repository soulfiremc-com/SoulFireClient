import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Console, Effect, FileSystem, Path } from "effect";
import {
  defaultJavaArgs,
  ensureJvm,
} from "../electron/native/integrated-server";
import {
  IntegratedServerError,
  mainProcessLayer,
} from "../electron/native/integrated-server-process";
import { runCommand } from "../src/tests/command";

// Bun can run under emulation on an ARM runner. Check the architecture
// of the Electron package we are building, even if Bun reports x64.
const checkJavaRuntime = Effect.gen(function* () {
  const arch = process.argv[2] ?? process.arch;
  if (arch !== "arm64" && arch !== "x64")
    return yield* IntegratedServerError.make({
      message: "Expected arm64 or x64",
    });
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({
    prefix: "soulfire-java-",
  });
  const signal = yield* Effect.abortSignal;
  const { javaExecPath } = yield* ensureJvm(
    path.join(directory, "Java runtime"),
    () => {},
    signal,
    () => {},
    { platform: process.platform, arch },
  );
  const { status, stderr } = yield* runCommand(javaExecPath, [
    ...defaultJavaArgs,
    "-XshowSettings:properties",
    "-version",
  ]);
  const machine = /^\s*os\.arch = (\S+)\s*$/mu.exec(stderr)?.[1];
  const native =
    arch === "arm64"
      ? machine === "aarch64"
      : machine === "amd64" || machine === "x86_64";
  if (
    status !== 0 ||
    !/^\s*java\.specification\.version = 25\s*$/mu.test(stderr) ||
    !native
  ) {
    return yield* IntegratedServerError.make({
      message: `Expected a working Java 25 runtime for ${process.platform} ${arch}`,
    });
  }
  return yield* Console.log(`Java 25 started on ${process.platform} ${arch}`);
});

NodeRuntime.runMain(
  checkJavaRuntime.pipe(
    Effect.scoped,
    Effect.timeout("5 minutes"),
    Effect.provide(mainProcessLayer),
  ),
);
