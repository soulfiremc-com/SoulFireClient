import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Effect, FileSystem, Path } from "effect";
import { effectTest } from "@/tests/effect-test";
import { hasJarManifest } from "./jar-manifest";
import { mainProcessLayer } from "./integrated-server-process";

const require = createRequire(__filename);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- adm-zip is loaded with require so its types are declared here
const AdmZip = require("adm-zip") as new () => {
  addFile: (name: string, content: Buffer) => void;
  addZipComment: (comment: string) => void;
  toBuffer: () => Buffer;
};

function zip(entries: string[], comment?: string): Buffer {
  const archive = new AdmZip();
  for (const entry of entries) archive.addFile(entry, Buffer.from(entry));
  if (comment !== undefined) archive.addZipComment(comment);
  return archive.toBuffer();
}

effectTest(
  "jar manifest check reads the zip central directory",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({
        prefix: "soulfire-jar-",
      });
      const cases: [string, Buffer, boolean][] = [
        [
          "manifest.jar",
          zip(["com/example/Main.class", "META-INF/MANIFEST.MF"]),
          true,
        ],
        [
          "commented.jar",
          zip(["meta-inf/manifest.mf"], "x".repeat(1000)),
          true,
        ],
        ["missing.jar", zip(["com/example/Main.class"]), false],
        ["text.jar", Buffer.from("not a zip archive"), false],
        ["empty.jar", Buffer.alloc(0), false],
      ];
      for (const [name, contents, expected] of cases) {
        const filePath = path.join(directory, name);
        yield* fs.writeFile(filePath, contents);
        const found = yield* hasJarManifest(filePath);
        assert.equal(found, expected, name);
      }
    }),
  { layer: mainProcessLayer },
);
