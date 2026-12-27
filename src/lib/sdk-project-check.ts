import { Code, ConnectError, type Transport } from "@connectrpc/connect";
import { Effect } from "effect";
import { BotService } from "@/generated/soulfire/bot_pb";
import { createRpcClient } from "./rpc";

export type SdkProjectCheckResult =
  | "ready"
  | "denied"
  | "reconnect"
  | "missing"
  | "timeout"
  | "unavailable";

/**
 * Ask the connected server for the same list that the SDK example reads.
 * A fresh read checks project access even when the status cache is warm.
 */
export function checkSdkProject(
  transport: Transport,
  instanceId: string,
): Effect.Effect<SdkProjectCheckResult> {
  return createRpcClient(BotService, transport)
    .getBotList({ instanceId })
    .pipe(
      Effect.timeout("8 seconds"),
      Effect.match({
        onSuccess: () => "ready" as const,
        onFailure: (error): SdkProjectCheckResult => {
          if (!(error instanceof ConnectError)) return "timeout";
          if (error.code === Code.PermissionDenied) return "denied";
          if (error.code === Code.Unauthenticated) return "reconnect";
          if (error.code === Code.NotFound) return "missing";
          if (error.code === Code.DeadlineExceeded) return "timeout";
          return "unavailable";
        },
      }),
    );
}
