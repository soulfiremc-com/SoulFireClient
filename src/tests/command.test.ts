import { expect } from "bun:test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect } from "effect";
import { projectToolsEnv, runCommand } from "@/tests/command";
import { effectTest } from "@/tests/effect-test";

const script = (source: string) => [process.execPath, ["-e", source]] as const;

effectTest(
  "gives the exit code and both outputs of a finished command",
  () =>
    Effect.gen(function* () {
      const result = yield* runCommand(
        ...script(
          'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)',
        ),
      );
      expect(result).toEqual({ status: 3, stdout: "out", stderr: "err" });
    }),
  { layer: NodeServices.layer },
);

effectTest(
  "adds the given variables to the inherited environment",
  () =>
    Effect.gen(function* () {
      const result = yield* runCommand(
        ...script(
          "process.stdout.write(process.env.SFC_COMMAND_TEST + ':' + (process.env.PATH !== undefined))",
        ),
        { env: { SFC_COMMAND_TEST: "set" } },
      );
      expect(result.stdout).toBe("set:true");
    }),
  { layer: NodeServices.layer },
);

effectTest(
  "puts the project's tools first on PATH",
  () =>
    Effect.gen(function* () {
      const env = yield* projectToolsEnv("/project");
      expect(env.PATH.startsWith("/project/node_modules/.bin")).toBe(true);
      expect(env.PATH.length).toBeGreaterThan(
        "/project/node_modules/.bin".length,
      );
    }),
  { layer: NodeServices.layer },
);
