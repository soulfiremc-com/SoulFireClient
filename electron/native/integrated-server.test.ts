import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Effect, FileSystem, Layer, Path } from "effect";
import { Digest } from "effect/crypto";
import { Hex } from "effect/encoding";
import type { App } from "electron";
import { stringifyJson } from "@/lib/json.ts";
import {
  FixtureError,
  effectTest,
  rejectionOf,
  runTestPromise,
} from "@/tests/effect-test";
import {
  ensureJvm,
  getSoulFireServerVersion,
  importCustomJar,
  integratedServerEnvironment,
  listCustomSoulFireServerJars,
  removeCustomSoulFireServerJar,
  resetIntegratedData,
  runIntegratedServerEffect,
} from "./integrated-server";
import {
  createIntegratedServerState,
  mainProcessLayer,
  runMainProcessEffect,
} from "./integrated-server-process";

const testLayer = Layer.mergeAll(mainProcessLayer, Digest.layerWebCrypto);

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

/** Serves every fetch of the code under test from the fake until the test ends. */
function useFetch(
  fake: (input: RequestInfo | URL) => Effect.Effect<Response, FixtureError>,
) {
  return Effect.acquireRelease(
    Effect.sync(() => {
      const original = globalThis.fetch;
      globalThis.fetch = (input) => runTestPromise(fake(input));
      return original;
    }),
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original;
      }),
  );
}

const sha256Hex = Effect.fn("sha256Hex")(function* (data: Uint8Array | string) {
  const digest = yield* Digest.Digest;
  const bytes =
    typeof data === "string" ? new TextEncoder().encode(data) : data;
  const hash = yield* digest.digest(Digest.sha256, bytes);
  return Hex.encode(hash);
});

/** An Electron app whose data paths all point at the directory. */
function fakeApp(directory: string): App {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
  return {
    getAppPath: () => directory,
    getPath: () => directory,
  } as unknown as App;
}

const tempApp = Effect.fn("tempApp")(function* (prefix: string) {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix });
  return { app: fakeApp(directory), directory };
});

/** Writes a fake Java that exits at once, so startup fails after the jar check. */
const writeFailingJava = Effect.fn("writeFailingJava")(function* (
  localData: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const javaHome =
    process.platform === "darwin"
      ? path.join(localData, "jvm-25", "Contents", "Home")
      : path.join(localData, "jvm-25");
  yield* fs.makeDirectory(path.join(javaHome, "bin"), { recursive: true });
  if (process.platform === "win32") {
    // Use the test runner itself. Bun rejects the JVM flags with exit code 1.
    yield* fs.copyFile(
      process.execPath,
      path.join(javaHome, "bin", "java.exe"),
    );
    return;
  }
  yield* fs.writeFileString(
    path.join(javaHome, "bin", "java"),
    "#!/bin/sh\nexit 1\n",
    { mode: 0o755 },
  );
});

function errorMessage(error: unknown): string {
  assert.ok(error instanceof Error);
  return error.message;
}

const windowsArmRuntime = "zulu25.38.201-ca-jre25.0.5.1-win_aarch64";
const windowsArmUrl = `https://cdn.azul.com/zulu/bin/${windowsArmRuntime}.zip`;
const windowsArmTarget = { platform: "win32", arch: "arm64" } as const;

effectTest(
  "a missing or invalid server override preserves the bundled server release",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory } = yield* tempApp("soulfire-pin-");
      const file = path.join(directory, "soulfire-server-version.txt");
      const read = () =>
        Effect.promise(() => getSoulFireServerVersion(app, "2.11.0"));
      const missing = yield* read();
      assert.equal(missing, "2.11.0");
      for (const invalid of [
        "",
        "  ",
        "<html>Not found</html>",
        "2.10.9\n2.11.0",
        "latest",
      ]) {
        yield* fs.writeFileString(file, invalid);
        const fallback = yield* read();
        assert.equal(fallback, "2.11.0");
      }
      yield* fs.writeFileString(file, "2.12.0-rc.1\n");
      const override = yield* read();
      assert.equal(override, "2.12.0-rc.1");
    }),
  { layer: testLayer },
);

effectTest(
  "clearing downloads keeps official projects, custom projects and imported jars",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory } = yield* tempApp("soulfire-clear-downloads-");
      const data = path.join(directory, "local-data");
      const preserved = [
        "soulfire/project.db",
        "soulfire-custom/project/project.db",
        "custom-jars/server.jar",
      ];
      const downloads = [
        "jvm-25/bin/java",
        "jars/server.jar",
        "jvm-25.download.part",
        "jvm-25.download.resume",
      ];
      for (const relative of [...preserved, ...downloads]) {
        const file = path.join(data, relative);
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, relative);
      }
      const state = createIntegratedServerState();
      yield* Effect.promise(() => resetIntegratedData(app, state));
      for (const relative of preserved) {
        const contents = yield* fs.readFileString(path.join(data, relative));
        assert.equal(contents, relative);
      }
      for (const relative of downloads) {
        const exists = yield* fs.exists(path.join(data, relative));
        assert.equal(exists, false, relative);
      }
    }),
  { layer: testLayer },
);

effectTest(
  "failed JVM extraction removes its archive and directory before startup is released",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory } = yield* tempApp("soulfire-preparation-");
      const archive = new TextEncoder().encode("invalid zip archive");
      const checksum = yield* sha256Hex(archive);
      let downloads = 0;
      yield* useFetch((input) =>
        Effect.sync(() => {
          const url = requestUrl(input);
          if (url.startsWith("https://api.azul.com/"))
            return Response.json([
              { name: `${windowsArmRuntime}.zip`, sha256_hash: checksum },
            ]);
          if (url.startsWith("https://api.adoptium.net/"))
            return Response.json([
              {
                binary: {
                  package: {
                    checksum,
                    link: "https://example.test/jvm.zip",
                  },
                },
                release_name: "test-jvm",
              },
            ]);
          assert.ok(
            url === "https://example.test/jvm.zip" || url === windowsArmUrl,
          );
          downloads++;
          return new Response(new Uint8Array(archive));
        }),
      );
      const state = createIntegratedServerState();
      for (let attempt = 0; attempt < 2; attempt++) {
        yield* rejectionOf(() =>
          runMainProcessEffect(
            runIntegratedServerEffect(
              app,
              state,
              [],
              { type: "official" },
              "2.11.0",
            ),
          ),
        );
        for (const suffix of [".download", ".extract"]) {
          const leftover = path.join(
            directory,
            "local-data",
            `jvm-25${suffix}`,
          );
          const left = yield* fs.exists(leftover);
          assert.equal(left, false);
        }
        assert.equal(state.startup, null);
        assert.equal(state.child, null);
        assert.equal(state.diagnostics.status, "failed");
      }
      assert.equal(downloads, 2);
    }),
  { layer: testLayer },
);

effectTest(
  "a verified jar starts without fetching release metadata",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory } = yield* tempApp("soulfire-offline-jar-");
      const requests: string[] = [];
      yield* useFetch((input) =>
        Effect.suspend(() => {
          requests.push(requestUrl(input));
          return Effect.fail(FixtureError.make({ message: "Failed to fetch" }));
        }),
      );
      const localData = path.join(directory, "local-data");
      yield* writeFailingJava(localData);
      const jarPath = path.join(
        localData,
        "jars",
        "SoulFireDedicated-2.11.0.jar",
      );
      yield* fs.makeDirectory(path.dirname(jarPath), { recursive: true });
      yield* fs.writeFileString(jarPath, "verified jar");
      const checksum = yield* sha256Hex("verified jar");
      yield* fs.writeFileString(`${jarPath}.sha256`, checksum);
      const state = createIntegratedServerState();

      const failure = yield* rejectionOf(() =>
        runMainProcessEffect(
          runIntegratedServerEffect(
            app,
            state,
            [],
            { type: "official" },
            "2.11.0",
          ),
        ),
      );

      assert.equal(
        errorMessage(failure),
        "Java exited with code 1 before SoulFire finished loading.",
      );
      assert.deepEqual(requests, []);
      assert.ok(
        state.diagnostics.logs.some(
          (log) => log.message === "SoulFire already downloaded and verified",
        ),
      );
    }),
  { layer: testLayer },
);

effectTest(
  "incomplete JVM metadata fails startup with a clear message",
  () =>
    Effect.gen(function* () {
      const { app } = yield* tempApp("soulfire-jvm-meta-");
      yield* useFetch(() =>
        Effect.sync(() => Response.json({ message: "not a list" })),
      );
      const state = createIntegratedServerState();

      const failure = yield* rejectionOf(() =>
        runMainProcessEffect(
          runIntegratedServerEffect(
            app,
            state,
            [],
            { type: "official" },
            "2.11.0",
          ),
        ),
      );

      assert.equal(errorMessage(failure), "JVM metadata was incomplete");
      assert.equal(state.diagnostics.error, "JVM metadata was incomplete");
      assert.equal(state.diagnostics.operation, "runtime");
      assert.equal(state.diagnostics.status, "failed");
    }),
  { layer: testLayer },
);

effectTest(
  "a jar download with the wrong checksum is removed and keeps the old jar",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory } = yield* tempApp("soulfire-jar-checksum-");
      const expected = yield* sha256Hex("expected jar");
      yield* useFetch((input) =>
        Effect.sync(() =>
          requestUrl(input).startsWith("https://api.github.com/")
            ? Response.json({
                assets: [
                  {
                    name: "SoulFireDedicated-2.11.0.jar",
                    digest: `sha256:${expected}`,
                  },
                ],
              })
            : new Response("tampered jar"),
        ),
      );
      const localData = path.join(directory, "local-data");
      yield* writeFailingJava(localData);
      const jarPath = path.join(
        localData,
        "jars",
        "SoulFireDedicated-2.11.0.jar",
      );
      yield* fs.makeDirectory(path.dirname(jarPath), { recursive: true });
      yield* fs.writeFileString(jarPath, "old jar");
      const state = createIntegratedServerState();

      const failure = yield* rejectionOf(() =>
        runMainProcessEffect(
          runIntegratedServerEffect(
            app,
            state,
            [],
            { type: "official" },
            "2.11.0",
          ),
        ),
      );

      assert.equal(
        errorMessage(failure),
        "SoulFire jar checksum verification failed",
      );
      const kept = yield* fs.readFileString(jarPath);
      assert.equal(kept, "old jar");
      const download = yield* fs.exists(`${jarPath}.download`);
      assert.equal(download, false);
      assert.equal(state.startup, null);
      assert.equal(state.diagnostics.operation, "server");
      assert.equal(state.diagnostics.status, "failed");
    }),
  { layer: testLayer },
);

effectTest(
  "a custom jar ID that is not a hash cannot choose the data directory",
  () =>
    Effect.gen(function* () {
      const { app } = yield* tempApp("soulfire-custom-id-");
      const state = createIntegratedServerState();

      const failure = yield* rejectionOf(() =>
        runMainProcessEffect(
          runIntegratedServerEffect(
            app,
            state,
            [],
            { type: "custom", jarId: "../../../../outside" },
            "2.11.0",
          ),
        ),
      );

      assert.match(errorMessage(failure), /no longer available/u);
      assert.equal(state.diagnostics.dataDirectory, "");
    }),
  { layer: testLayer },
);

effectTest(
  "the Java library path never includes the working directory",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const delimiter = process.platform === "win32" ? ";" : ":";
      const javaHome = path.join("/opt", "java");
      const lib = path.join(javaHome, "lib");
      const server = path.join(javaHome, "lib", "server");
      const withoutParent = yield* integratedServerEnvironment(javaHome, {});
      assert.equal(
        withoutParent.LD_LIBRARY_PATH,
        [lib, server].join(delimiter),
      );
      const withParent = yield* integratedServerEnvironment(javaHome, {
        DYLD_LIBRARY_PATH: `${delimiter}/usr/lib${delimiter}`,
      });
      assert.equal(
        withParent.DYLD_LIBRARY_PATH,
        [lib, server, "/usr/lib"].join(delimiter),
      );
    }),
  { layer: testLayer },
);

const require = createRequire(__filename);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- adm-zip is loaded with require so its types are declared here
const AdmZip = require("adm-zip") as new () => {
  addFile: (name: string, content: Buffer) => void;
  toBuffer: () => Buffer;
};

effectTest(
  "Windows ARM64 installs a verified native JRE and reuses it without a second request",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { directory } = yield* tempApp("soulfire-arm-");
      const jvm = path.join(directory, "Java runtime");
      const zip = new AdmZip();
      zip.addFile(
        `${windowsArmRuntime}/bin/java.exe`,
        Buffer.from("sample executable"),
      );
      const archive = zip.toBuffer();
      const checksum = yield* sha256Hex(archive);
      let requests = 0;
      yield* useFetch((input) =>
        Effect.sync(() => {
          requests++;
          const url = new URL(requestUrl(input));
          if (requests === 1) {
            assert.equal(url.origin, "https://api.azul.com");
            assert.equal(url.searchParams.get("os"), "windows");
            assert.equal(url.searchParams.get("arch"), "aarch64");
            assert.equal(url.searchParams.get("java_version"), "25");
            assert.equal(url.searchParams.get("java_package_type"), "jre");
            assert.equal(url.searchParams.get("include_fields"), "sha256_hash");
            return Response.json([
              { name: `${windowsArmRuntime}.zip`, sha256_hash: checksum },
            ]);
          }
          assert.equal(url.href, windowsArmUrl);
          return new Response(new Uint8Array(archive));
        }),
      );
      const signal = yield* Effect.abortSignal;
      const prepare = ensureJvm(
        jvm,
        () => {},
        signal,
        () => {},
        windowsArmTarget,
      );
      const installed = yield* prepare;
      const cached = yield* prepare;
      assert.deepEqual(cached, installed);
      assert.equal(installed.javaHomeDir, jvm);
      assert.equal(installed.javaExecPath, path.join(jvm, "bin", "java.exe"));
      const contents = yield* fs.readFileString(installed.javaExecPath);
      assert.equal(contents, "sample executable");
      assert.equal(requests, 2);
    }),
  { layer: testLayer },
);

effectTest(
  "a missing or mismatched Windows ARM64 release cannot replace the runtime",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { directory } = yield* tempApp("soulfire-arm-");
      const jvm = path.join(directory, "jvm-25");
      const name = `${windowsArmRuntime}.zip`;
      const checksum = yield* sha256Hex("expected archive");
      let metadata: unknown = [];
      let downloads = 0;
      yield* useFetch((input) =>
        Effect.sync(() => {
          if (requestUrl(input) === windowsArmUrl) {
            downloads++;
            return new Response("wrong archive");
          }
          return Response.json(metadata);
        }),
      );
      const signal = yield* Effect.abortSignal;
      const prepare = ensureJvm(
        jvm,
        () => {},
        signal,
        () => {},
        windowsArmTarget,
      );
      for (const response of [
        [],
        [{ name }],
        [{ name: name.replace("aarch64", "x64"), sha256_hash: checksum }],
      ]) {
        metadata = response;
        const failure = yield* Effect.flip(prepare);
        assert.equal(failure.message, "JVM metadata was incomplete");
      }
      assert.equal(downloads, 0);
      metadata = [{ name, sha256_hash: checksum }];
      const failure = yield* Effect.flip(prepare);
      assert.equal(failure.message, "JVM checksum verification failed");
      assert.equal(downloads, 1);
      const files = yield* fs.readDirectory(directory);
      assert.deepEqual(files, []);
    }),
  { layer: testLayer },
);

function serverJar(marker: string): Buffer {
  const archive = new AdmZip();
  archive.addFile("META-INF/MANIFEST.MF", Buffer.from("Manifest-Version: 1.0"));
  archive.addFile("marker.txt", Buffer.from(marker));
  return archive.toBuffer();
}

const customJarFixture = Effect.fn("customJarFixture")(function* () {
  const path = yield* Path.Path;
  const { app, directory } = yield* tempApp("soulfire-custom-");
  return {
    app,
    directory,
    customJarsDir: path.join(directory, "local-data", "custom-jars"),
  };
});

const sortedEntries = Effect.fn("sortedEntries")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const entries = yield* fs.readDirectory(directory);
  return entries.toSorted();
});

effectTest(
  "parallel custom jar imports are all kept in the index",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory, customJarsDir } = yield* customJarFixture();
      const sources = yield* Effect.forEach(
        ["a", "b", "c", "d"],
        (name) => {
          const source = path.join(directory, `${name}.jar`);
          return fs.writeFile(source, serverJar(name)).pipe(Effect.as(source));
        },
        { concurrency: "unbounded" },
      );

      const imported = yield* Effect.forEach(
        sources,
        (source) => importCustomJar(app, source),
        { concurrency: "unbounded" },
      );

      const listed = yield* Effect.promise(() =>
        listCustomSoulFireServerJars(app),
      );
      assert.deepEqual(
        listed.map((jar) => jar.id).toSorted(),
        imported.map((jar) => jar.id).toSorted(),
      );
      // Only the stored jars and the index remain, without temporary files.
      const entries = yield* sortedEntries(customJarsDir);
      assert.deepEqual(
        entries,
        [...imported.map((jar) => `${jar.id}.jar`), "index.json"].toSorted(),
      );
    }),
  { layer: testLayer },
);

effectTest(
  "importing replaces a damaged stored copy and rejects files without a manifest",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory, customJarsDir } = yield* customJarFixture();
      const source = path.join(directory, "server.jar");
      const contents = serverJar("server");
      yield* fs.writeFile(source, contents);
      const id = yield* sha256Hex(contents);
      yield* fs.makeDirectory(customJarsDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(customJarsDir, `${id}.jar`),
        "truncated",
      );

      const jar = yield* importCustomJar(app, source);

      assert.equal(jar.id, id);
      const stored = yield* fs.readFile(jar.path);
      assert.deepEqual(Buffer.from(stored), contents);

      const invalid = path.join(directory, "invalid.jar");
      yield* fs.writeFileString(invalid, "not a zip archive");
      const failure = yield* Effect.flip(importCustomJar(app, invalid));
      assert.match(errorMessage(failure), /not a valid jar/u);
      const entries = yield* sortedEntries(customJarsDir);
      assert.deepEqual(entries, [`${id}.jar`, "index.json"]);
    }),
  { layer: testLayer },
);

effectTest(
  "a damaged index is moved aside and removal cannot delete other files",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { app, directory, customJarsDir } = yield* customJarFixture();
      yield* fs.makeDirectory(customJarsDir, { recursive: true });
      const indexPath = path.join(customJarsDir, "index.json");
      yield* fs.writeFileString(indexPath, "{ broken");

      const afterRepair = yield* Effect.promise(() =>
        listCustomSoulFireServerJars(app),
      );
      assert.deepEqual(afterRepair, []);
      const movedAside = yield* fs.readFileString(`${indexPath}.invalid`);
      assert.equal(movedAside, "{ broken");

      const outside = path.join(directory, "outside.txt");
      yield* fs.writeFileString(outside, "keep");
      const id = "a".repeat(64);
      const index = stringifyJson({
        jars: [
          {
            id,
            importedAt: "2026-01-01T00:00:00.000Z",
            originalName: "server.jar",
            path: outside,
            sha256: id,
            size: 4,
          },
        ],
      });
      yield* fs.writeFileString(indexPath, index);
      yield* fs.writeFileString(path.join(customJarsDir, `${id}.jar`), "jar");

      const [listed] = yield* Effect.promise(() =>
        listCustomSoulFireServerJars(app),
      );
      assert.equal(listed?.path, path.join(customJarsDir, `${id}.jar`));
      yield* Effect.promise(() => removeCustomSoulFireServerJar(app, id));
      const outsideText = yield* fs.readFileString(outside);
      assert.equal(outsideText, "keep");
      const afterRemoval = yield* Effect.promise(() =>
        listCustomSoulFireServerJars(app),
      );
      assert.deepEqual(afterRemoval, []);
    }),
  { layer: testLayer },
);
