import { runTestPromise } from "@/tests/run-test-promise";
import assert from "node:assert/strict";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Effect, Schema } from "effect";
import { InstanceService } from "@/generated/soulfire/instance_pb";
import type { WelcomePlan } from "@/lib/welcome.ts";
import { effectTest } from "@/tests/effect-test";
import { applyWelcomePlan, WelcomeSetupError } from "./welcome-setup";

const plan: WelcomePlan = {
  goal: "test",
  address: "play.example.com",
  accounts: "microsoft",
  botCount: 0,
};

effectTest(
  "a failed stage reports the progress so far, and a retry skips finished stages",
  () =>
    Effect.gen(function* () {
      const failure = new ConnectError("Unavailable", Code.Unavailable);
      let created = 0;
      let addressWrites = 0;
      const transport = createRouterTransport((router) => {
        router.service(InstanceService, {
          createInstance() {
            created++;
            return { id: "project-id" };
          },
          updateInstanceConfigEntry(request) {
            assert.equal(request.id, "project-id");
            if (++addressWrites === 1)
              return runTestPromise(Effect.fail(failure));
            return {};
          },
        });
      });
      const stages: string[] = [];

      const record = (stage: string) => {
        stages.push(stage);
      };

      const error = yield* applyWelcomePlan({
        transport,
        plan,
        projectName: "Demo",
        onStage: record,
      }).pipe(Effect.flip);
      assert.ok(Schema.is(WelcomeSetupError)(error));
      assert.equal(error.stage, "server");
      assert.deepEqual(error.progress, {
        instanceId: "project-id",
        done: ["project"],
      });
      assert.equal(ConnectError.from(error.cause).code, Code.Unavailable);

      const result = yield* applyWelcomePlan({
        transport,
        plan,
        projectName: "Demo",
        progress: error.progress,
        onStage: record,
      });
      assert.deepEqual(result, { instanceId: "project-id", startedBots: 0 });
      assert.equal(created, 1);
      assert.deepEqual(stages, ["project", "server", "server"]);
    }),
);
