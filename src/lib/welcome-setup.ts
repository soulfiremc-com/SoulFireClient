import type { Transport } from "@connectrpc/connect";
import { Cause, Deferred, Effect, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { BotDesiredState, BotService } from "@/generated/soulfire/bot_pb";
import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import { InstanceService } from "@/generated/soulfire/instance_pb";
import { MCAuthService } from "@/generated/soulfire/mc-auth_pb";
import { selectBotsToStart } from "@/lib/bot-fleet.ts";
import { collectCredentialLogins } from "@/lib/credential-login-stream.ts";
import { formatAccountName } from "@/lib/generate-accounts.ts";
import { jsonToValue } from "@/lib/protobuf.ts";
import { createRpcClient } from "@/lib/rpc";
import { toMinecraftAccountProto } from "@/lib/types.ts";
import type { WelcomePlan } from "@/lib/welcome.ts";

const STAGES = ["project", "server", "accounts", "bots"] as const;

export type WelcomeSetupStage = (typeof STAGES)[number];

/** What an earlier run already finished, so a retry does not repeat it. */
export interface WelcomeSetupProgress {
  instanceId: string | null;
  done: readonly WelcomeSetupStage[];
}

export const EMPTY_WELCOME_PROGRESS: WelcomeSetupProgress = {
  instanceId: null,
  done: [],
};

export class WelcomeSetupError extends TaggedFailure<
  WelcomeSetupError,
  { readonly brand: unique symbol }
>()("WelcomeSetupError", {
  stage: Schema.Literals(STAGES),
  progress: Schema.Struct({
    instanceId: Schema.NullOr(Schema.String),
    done: Schema.Array(Schema.Literals(STAGES)),
  }),
  cause: Schema.Unknown,
}) {}

class SetupStepError extends TaggedFailure<
  SetupStepError,
  { readonly brand: unique symbol }
>()("SetupStepError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Unknown),
}) {}
export const WELCOME_BOT_NAME_FORMAT = "Bot_%d";

/** The stages a plan needs, in order. */
export function getWelcomeSetupStages(plan: WelcomePlan): WelcomeSetupStage[] {
  const stages: WelcomeSetupStage[] = ["project"];
  if (plan.address !== null) stages.push("server");
  if (plan.accounts === "offline" && plan.botCount > 0) {
    stages.push("accounts", "bots");
  }
  return stages;
}

/**
 * Creates the first project from the welcome answers: the project, its target
 * server, offline accounts, and running bots. A failed stage fails with a
 * WelcomeSetupError with the progress so far, which a retry passes back.
 */
export const applyWelcomePlan = Effect.fn("applyWelcomePlan")(function* ({
  transport,
  plan,
  projectName,
  progress = EMPTY_WELCOME_PROGRESS,
  onStage,
}: {
  transport: Transport;
  plan: WelcomePlan;
  projectName: string;
  progress?: WelcomeSetupProgress;
  onStage?: (stage: WelcomeSetupStage) => void;
}) {
  const instances = createRpcClient(InstanceService, transport);
  const done = new Set(progress.done);
  const result = { instanceId: progress.instanceId, startedBots: 0 };

  for (const stage of getWelcomeSetupStages(plan)) {
    if (done.has(stage)) continue;
    onStage?.(stage);
    yield* Effect.gen(function* () {
      switch (stage) {
        case "project": {
          const created = yield* instances.createInstance({
            friendlyName: projectName,
          });
          result.instanceId = created.id;
          break;
        }
        case "server": {
          yield* instances.updateInstanceConfigEntry({
            id: yield* requireId(result.instanceId),
            namespace: "bot",
            key: "address",
            value: jsonToValue(plan.address ?? ""),
          });
          break;
        }
        case "accounts": {
          const instanceId = yield* requireId(result.instanceId);
          yield* addOfflineAccounts(transport, instanceId, plan);
          break;
        }
        case "bots": {
          const instanceId = yield* requireId(result.instanceId);
          result.startedBots = yield* startBots(
            transport,
            instanceId,
            plan.botCount,
          );
          break;
        }
        default: {
          stage satisfies never;
        }
      }
    }).pipe(
      // Thrown errors and RPC failures both report the stage that failed.
      Effect.catchCause((cause) =>
        Effect.fail(
          WelcomeSetupError.make({
            stage,
            progress: { instanceId: result.instanceId, done: [...done] },
            cause: Cause.squash(cause),
          }),
        ),
      ),
    );
    done.add(stage);
  }

  if (result.instanceId === null)
    return yield* WelcomeSetupError.make({
      stage: "project",
      progress: { instanceId: null, done: [...done] },
      cause: new Error("The project was not created"),
    });
  return {
    instanceId: result.instanceId,
    startedBots: result.startedBots,
  };
});

function requireId(instanceId: string | null) {
  return instanceId === null
    ? Effect.fail(
        SetupStepError.make({ message: "The project was not created" }),
      )
    : Effect.succeed(instanceId);
}

const addOfflineAccounts = Effect.fn("addOfflineAccounts")(function* (
  transport: Transport,
  instanceId: string,
  plan: WelcomePlan,
) {
  const usernames = Array.from({ length: plan.botCount }, (_, index) =>
    formatAccountName(WELCOME_BOT_NAME_FORMAT, index + 1),
  );
  const auth = createRpcClient(MCAuthService, transport);
  // Nothing cancels the welcome setup sign-in.
  const cancelled = yield* Deferred.make<undefined>();
  const { outcome, accounts, error } = yield* collectCredentialLogins(
    auth.loginCredentials({
      instanceId,
      service: AccountTypeCredentials.OFFLINE,
      payload: usernames,
    }),
    usernames.length,
    () => {},
    cancelled,
  );
  if (accounts.length === 0) {
    return yield* SetupStepError.make({
      message:
        error instanceof Error
          ? error.message
          : `Offline account generation ended: ${outcome}`,
      cause: error,
    });
  }
  return yield* createRpcClient(
    InstanceService,
    transport,
  ).addInstanceAccountsBatch({
    id: instanceId,
    accounts: accounts.map((account) => toMinecraftAccountProto(account)),
  });
});

const startBots = Effect.fn("startBots")(function* (
  transport: Transport,
  instanceId: string,
  count: number,
) {
  const bots = createRpcClient(BotService, transport);
  const { bots: list } = yield* bots.getBotList({ instanceId });
  const response = yield* bots.setBotsDesiredState({
    instanceId,
    botIds: selectBotsToStart(list, count, false),
    desiredState: BotDesiredState.RUNNING,
  });
  return response.bots.length;
});
