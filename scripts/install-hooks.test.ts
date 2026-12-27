import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Path } from "effect";
import { stringifyJson } from "../src/lib/json.ts";
import { projectToolsEnv, runCommand } from "../src/tests/command.ts";
import { effectNodeTest } from "./effect-node-test.ts";

const project = fileURLToPath(new URL("../", import.meta.url));
// Each test runs Git, the installer, and Lefthook in child processes. Bun's
// default 5 second test timeout is too short for them on a busy machine.
const hookTimeout = 60_000;

const run = (cwd: string, command: string, args: readonly string[]) =>
  Effect.gen(function* () {
    const env = yield* projectToolsEnv(project);
    return yield* runCommand(command, args, { cwd, env });
  });

const git = (cwd: string, ...args: string[]) =>
  Effect.gen(function* () {
    const result = yield* run(cwd, "git", args);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout.trim();
  });

const installer = Path.Path.pipe(
  Effect.map((path) => path.join(project, "scripts/install-hooks.ts")),
);

const install = (cwd: string) =>
  Effect.gen(function* () {
    const script = yield* installer;
    return yield* run(cwd, "node", [script]);
  });

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.makeTempDirectoryScoped({
    prefix: "lefthook-migration-",
  });
  yield* git(cwd, "init", "--initial-branch=main");
  yield* git(cwd, "config", "user.name", "Hook Test");
  yield* git(cwd, "config", "user.email", "hook-test@example.invalid");
  yield* git(cwd, "config", "commit.gpgsign", "false");
  yield* fs.copyFile(
    path.join(project, "lefthook.yml"),
    path.join(cwd, "lefthook.yml"),
  );
  yield* fs.makeDirectory(path.join(cwd, "lint"));
  yield* fs.makeDirectory(path.join(cwd, "scripts"));
  for (const config of [
    "scripts/check-staged-secrets.ts",
    ".oxlintrc.json",
    ".oxfmtrc.json",
    "lint/effect-native.mjs",
    "lint/promise-chain.mjs",
  ]) {
    const source = path.join(project, config);
    if (yield* fs.exists(source))
      yield* fs.copyFile(source, path.join(cwd, config));
  }
  yield* fs.symlink(
    path.join(project, "node_modules"),
    path.join(cwd, "node_modules"),
  );
  yield* fs.writeFileString(
    path.join(cwd, "package.json"),
    stringifyJson({
      scripts: { knip: "knip" },
      devDependencies: { knip: "*" },
    }),
  );
  yield* fs.writeFileString(
    path.join(cwd, "knip.json"),
    stringifyJson({ entry: ["src/*.ts"], project: ["src/*.ts"] }),
  );
  yield* fs.writeFileString(path.join(cwd, ".gitignore"), "node_modules/\n");
  yield* fs.makeDirectory(path.join(cwd, "src"));
  return cwd;
});

effectNodeTest(
  "dependency preparation migrates the legacy Husky hook path",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fixture;
      yield* git(cwd, "config", "core.hooksPath", ".husky/_");
      const result = yield* install(cwd);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const hooksPath = yield* run(cwd, "git", [
        "config",
        "--local",
        "--get",
        "core.hooksPath",
      ]);
      assert.equal(hooksPath.status, 1);
      const hook = yield* fs.readFileString(
        path.join(cwd, ".git/hooks/pre-commit"),
      );
      assert.match(hook, /lefthook/u);
    }),
  { timeout: hookTimeout },
);

effectNodeTest(
  "dependency preparation preserves a custom hook path",
  () =>
    Effect.gen(function* () {
      const cwd = yield* fixture;
      yield* git(cwd, "config", "core.hooksPath", "custom-hooks");
      yield* install(cwd);
      const hooksPath = yield* git(cwd, "config", "--get", "core.hooksPath");
      assert.equal(hooksPath, "custom-hooks");
    }),
  { timeout: hookTimeout },
);

effectNodeTest(
  "a real commit formats a spaced filename and preserves its unstaged changes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fixture;
      const file = path.join(cwd, "src/hook sample.ts");
      yield* fs.writeFileString(
        file,
        "export const first = 0;\n\nexport const second = 0;\n",
      );
      yield* git(cwd, "add", ".");
      yield* git(cwd, "commit", "-m", "test: add hook fixture");
      const installed = yield* install(cwd);
      assert.equal(installed.status, 0, installed.stderr || installed.stdout);
      yield* fs.writeFileString(
        file,
        "export const first=1;\n\nexport const second = 0;\n",
      );
      yield* git(cwd, "add", "src/hook sample.ts");
      yield* fs.writeFileString(
        file,
        "export const first=1;\n\nexport const second = 2;\n",
      );
      yield* git(cwd, "commit", "-m", "test: format staged changes");
      const committed = yield* git(cwd, "show", "HEAD:src/hook sample.ts");
      assert.match(committed, /first = 1/u);
      assert.match(committed, /second = 0/u);
      const working = yield* fs.readFileString(file);
      assert.match(working, /second = 2/u);
      const unstaged = yield* git(cwd, "diff", "--", "src/hook sample.ts");
      assert.match(unstaged, /second = 2/u);
    }),
  { timeout: hookTimeout },
);

effectNodeTest(
  "a real commit rejects invalid staged syntax",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fixture;
      const installed = yield* install(cwd);
      assert.equal(installed.status, 0, installed.stderr || installed.stdout);
      yield* fs.writeFileString(
        path.join(cwd, "src/broken.ts"),
        "export const broken = ;\n",
      );
      yield* git(cwd, "add", ".");
      const result = yield* run(cwd, "git", [
        "commit",
        "-m",
        "test: reject invalid syntax",
      ]);
      assert.notEqual(result.status, 0);
      const head = yield* run(cwd, "git", ["rev-parse", "--verify", "HEAD"]);
      assert.notEqual(head.status, 0);
    }),
  { timeout: hookTimeout },
);
