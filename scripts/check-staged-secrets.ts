import { TaggedError as TaggedFailure } from "effect/Schema";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import process from "node:process";
import { lintSource } from "@secretlint/core";
import { creator } from "@secretlint/secretlint-rule-preset-recommend";

class GitIndexError extends TaggedFailure<
  GitIndexError,
  { readonly brand: unique symbol }
>()("GitIndexError", {}) {}

const git = Effect.fn("git")(function* (args: string[]) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make("git", args, { stdin: "ignore", stderr: "inherit" }),
  );
  const output = yield* handle.stdout.pipe(Stream.decodeText, Stream.mkString);
  if ((yield* handle.exitCode) !== 0) return yield* GitIndexError.make({});
  return output;
}, Effect.scoped);

const scan = Effect.gen(function* () {
  const changes = yield* git([
    "diff",
    "--cached",
    "--numstat",
    "-z",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--ignore-submodules=all",
    "--diff-filter=AMT",
  ]);
  for (const record of changes.split("\0")) {
    if (record.length === 0 || record.startsWith("-\t")) continue;
    const filePath = record.split("\t").slice(2).join("\t");
    const content = yield* git(["cat-file", "blob", `:${filePath}`]);
    const result = yield* Effect.promise(() =>
      lintSource({
        source: { content, filePath, contentType: "text" },
        options: {
          maskSecrets: true,
          config: { rules: [{ id: creator.meta.id, rule: creator }] },
        },
      }),
    );
    for (const message of result.messages) {
      process.stderr.write(
        `${filePath}:${message.loc.start.line} possible secret (${message.ruleId})\n`,
      );
      process.exitCode = 1;
    }
  }
});
NodeRuntime.runMain(scan.pipe(Effect.provide(NodeServices.layer)));
