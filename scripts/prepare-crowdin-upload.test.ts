import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Path, Record as Rec } from "effect";
import { stringifyJson } from "../src/lib/json.ts";
import { runCommand } from "../src/tests/command.ts";
import { effectNodeTest } from "./effect-node-test.ts";

const script = fileURLToPath(
  new URL("prepare-crowdin-upload.ts", import.meta.url),
);

// The file system lists entries in its own order, which differs between
// file systems. Crowdin matches files by glob, so only the set of files matters.
const listDirectory = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* fs.readDirectory(path);
    return entries.toSorted();
  });

interface PullRequestFile {
  filename: string;
  status: string;
}

const prepare = (files: PullRequestFile[][]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({
      prefix: "crowdin-upload-",
    });
    const repository = path.join(root, "repository");
    const destination = path.join(root, "upload");
    for (const [file, contents] of Rec.toEntries({
      "locales/en-US/common.json": '{"greeting":"Hello"}',
      "locales/en-US/script.editor.json": '{"title":"Editor"}',
      "locales/de-DE/common.json": '{"greeting":"Hallo"}',
      "locales/fr-FR/common.json": '{"greeting":"Bonjour"}',
      "locales/ja-JP/script.editor.json": '{"title":"エディター"}',
      "locales/de-DE/unknown.json": '{"unknown":"Unbekannt"}',
      "README.md": "Documentation",
    })) {
      const target = path.join(repository, file);
      yield* fs.makeDirectory(path.dirname(target), { recursive: true });
      yield* fs.writeFileString(target, contents);
    }
    const filesPath = path.join(root, "files.json");
    yield* fs.writeFileString(filesPath, stringifyJson(files));
    const result = yield* runCommand(process.execPath, [
      script,
      repository,
      filesPath,
      destination,
    ]);
    assert.equal(result.status, 0, result.stderr);
    return { destination, output: result.stdout.trim() };
  });

effectNodeTest(
  "stages source files and changed translations across paginated PR files",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { destination, output } = yield* prepare([
        [
          { filename: "locales/de-DE/common.json", status: "modified" },
          { filename: "locales/en-US/common.json", status: "modified" },
          { filename: "README.md", status: "modified" },
        ],
        [
          { filename: "locales/ja-JP/script.editor.json", status: "renamed" },
          { filename: "locales/de-DE/unknown.json", status: "added" },
          { filename: "locales/it-IT/common.json", status: "modified" },
          { filename: "locales/fr-FR/common.json", status: "removed" },
        ],
      ]);

      assert.equal(output, "has_translations=true");
      const locales = yield* listDirectory(path.join(destination, "locales"));
      assert.deepEqual(locales, ["de-DE", "en-US", "ja-JP"]);
      const german = yield* listDirectory(
        path.join(destination, "locales/de-DE"),
      );
      assert.deepEqual(german, ["common.json"]);
      const english = yield* listDirectory(
        path.join(destination, "locales/en-US"),
      );
      assert.deepEqual(english, ["common.json", "script.editor.json"]);
      const germanCommon = yield* fs.readFileString(
        path.join(destination, "locales/de-DE/common.json"),
      );
      assert.equal(germanCommon, '{"greeting":"Hallo"}');
      const japaneseEditor = yield* fs.readFileString(
        path.join(destination, "locales/ja-JP/script.editor.json"),
      );
      assert.equal(japaneseEditor, '{"title":"エディター"}');
    }),
);

effectNodeTest("source-only edits do not stage unrelated translations", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const { destination, output } = yield* prepare([
      [{ filename: "locales/en-US/common.json", status: "modified" }],
    ]);

    assert.equal(output, "has_translations=false");
    const locales = yield* listDirectory(path.join(destination, "locales"));
    assert.deepEqual(locales, ["en-US"]);
  }),
);
