import { Config, Effect, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** What a finished command printed and how it exited. */
export interface CommandResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

// The PATH list separator, which Node's path module calls `delimiter`.
const pathDelimiter = process.platform === "win32" ? ";" : ":";

/**
 * The environment for child processes that puts the project's tools in
 * `node_modules/.bin` first on the inherited PATH.
 */
export const projectToolsEnv = (project: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const inherited = yield* Config.String("PATH").pipe(Config.withDefault(""));
    return {
      PATH: `${path.join(project, "node_modules/.bin")}${pathDelimiter}${inherited}`,
    };
  });

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  stream.pipe(Stream.decodeText, Stream.mkString);

/**
 * Runs a command to completion and gives its exit code and output, like
 * `spawnSync`. Without `extendEnv: false`, `env` adds to the environment of
 * the test process.
 *
 * This file imports only Effect, so script tests that Node runs can use it.
 */
export const runCommand = (
  command: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly extendEnv?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        ...(options.cwd !== undefined && { cwd: options.cwd }),
        ...(options.env !== undefined && { env: { ...options.env } }),
        extendEnv: options.extendEnv ?? true,
      }),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [text(child.stdout), text(child.stderr), child.exitCode],
      { concurrency: "unbounded" },
    );
    const result: CommandResult = { status, stdout, stderr };
    return result;
  }).pipe(Effect.scoped);
