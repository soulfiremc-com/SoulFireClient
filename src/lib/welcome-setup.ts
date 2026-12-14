import type { Transport } from "@connectrpc/connect";
import { Cause, Effect, Schema } from "effect";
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
 * server, offline accounts, and running bots. A failed stage rejects with a
 * WelcomeSetupError with the progress so far, which a retry passes back.
 */
export function applyWelcomePlan(options: {
  transport: Transport;
  plan: WelcomePlan;
  projectName: string;
  progress?: WelcomeSetupProgress;
  onStage?: (stage: WelcomeSetupStage) => void;
}): Promise<{ instanceId: string; startedBots: number }> {
  return Effect.runPromise(welcomePlan(options));
}

const welcomePlan = Effect.fn("welcomePlan")(function* ({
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
            id: requireId(result.instanceId),
            namespace: "bot",
            key: "address",
            value: jsonToValue(plan.address ?? ""),
          });
          break;
        }
        case "accounts": {
          yield* addOfflineAccounts(
            transport,
            requireId(result.instanceId),
            plan,
          );
          break;
        }
        case "bots": {
          result.startedBots = yield* startBots(
            transport,
            requireId(result.instanceId),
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

  return {
    instanceId: requireId(result.instanceId),
    startedBots: result.startedBots,
  };
});

function requireId(instanceId: string | null): string {
  if (instanceId === null) throw new Error("The project was not created");
  return instanceId;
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
  const { result } = collectCredentialLogins(
    (signal) =>
      auth.loginCredentials(
        {
          instanceId,
          service: AccountTypeCredentials.OFFLINE,
          payload: usernames,
        },
        { signal },
      ),
    usernames.length,
    () => {},
  );
  const { outcome, accounts, error } = yield* Effect.promise(() => result);
  if (accounts.length === 0) {
    throw error instanceof Error
      ? error
      : new Error(`Offline account generation ended: ${outcome}`);
  }
  yield* createRpcClient(InstanceService, transport).addInstanceAccountsBatch({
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
