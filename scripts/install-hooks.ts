import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Console, Effect, Runtime, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** A step failed. The process exits with that step's code. */
class StepFailed extends TaggedFailure<
  StepFailed,
  { readonly brand: unique symbol }
>()("StepFailed", { code: Schema.Int }) {
  override get [Runtime.errorExitCode]() {
    return this.code;
  }
  // The failed command already printed its own error.
  override readonly [Runtime.errorReported] = false;
}

const inherit = {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
} as const;

const installHooks = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // Published archives do not need local Git hooks.
  const gitDirectory = yield* spawner
    .exitCode(
      ChildProcess.make("git", ["rev-parse", "--git-dir"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    )
    .pipe(Effect.orElseSucceed(() => 1));
  if (gitDirectory !== 0) return 0;

  const hooksPath = yield* spawner
    .string(
      ChildProcess.make("git", [
        "config",
        "--local",
        "--get",
        "core.hooksPath",
      ]),
    )
    .pipe(
      Effect.map((output) => output.trim()),
      Effect.orElseSucceed(() => ""),
    );

  // Remove only Husky's known paths. Lefthook reports other custom paths itself.
  if (hooksPath === ".husky" || hooksPath === ".husky/_") {
    const unset = yield* spawner
      .exitCode(
        ChildProcess.make(
          "git",
          ["config", "--local", "--unset-all", "core.hooksPath"],
          inherit,
        ),
      )
      .pipe(Effect.orElseSucceed(() => 1));
    if (unset !== 0) return unset;
  }

  return yield* spawner
    .exitCode(ChildProcess.make("lefthook", ["install"], inherit))
    .pipe(
      Effect.catch((error) => Console.error(error.message).pipe(Effect.as(1))),
    );
});

NodeRuntime.runMain(
  installHooks.pipe(
    Effect.flatMap((code) =>
      code === 0 ? Effect.void : Effect.fail(StepFailed.make({ code })),
    ),
    Effect.provide(NodeServices.layer),
  ),
);
