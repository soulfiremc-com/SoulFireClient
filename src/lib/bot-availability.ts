import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  type BotInfoResponse,
  BotInfoResponseSchema,
} from "@/generated/soulfire/bot_pb";

// Older servers fail with a NullPointerException when a bot is connected but
// has not joined a world yet, for example "...minecraft().level" is null.
const MISSING_WORLD_MESSAGE =
  /"[^"]*\b(level|player)" is null|^Bot (level|player) is not available$/u;

/**
 * Whether a bot RPC failed because the bot is offline or not in a world yet.
 * The bot page shows its offline state for these errors instead of an error page.
 */
export function isBotNotReadyError(error: unknown): error is ConnectError {
  if (!(error instanceof ConnectError)) return false;
  if (error.code === Code.FailedPrecondition) return true;
  return (
    error.code === Code.Internal && MISSING_WORLD_MESSAGE.test(error.rawMessage)
  );
}

/**
 * The bot info to show when the server says the bot is not in a world. The
 * page keeps the last known status and shows the bot as not connected, so the
 * next poll can bring the live state back.
 */
export function withoutLiveState(previous: BotInfoResponse | undefined) {
  return create(BotInfoResponseSchema, {
    status: previous?.status,
    connection: previous?.connection,
  });
}
