import { TaggedError as TaggedFailure } from "effect/Schema";
import { createRpcClient } from "@/lib/rpc";
import type { Transport } from "@connectrpc/connect";
import { Schema, Effect, Stream } from "effect";
import { ScriptService } from "@/generated/soulfire/script_pb";

class ScriptActivationError extends TaggedFailure<
  ScriptActivationError,
  { readonly brand: unique symbol }
>()("ScriptActivationError", {
  message: Schema.String,
}) {}

/** Activates a script and waits until the server confirms that it started. */
export const activateScript = Effect.fn("activateScript")(function* (
  transport: Transport,
  instanceId: string,
  scriptId: string,
) {
  const client = createRpcClient(ScriptService, transport);
  // Closing the monitoring stream after confirmation leaves the script running.
  const started = yield* client.activateScript({ instanceId, scriptId }).pipe(
    Stream.filter((event) => event.event.case === "scriptStarted"),
    Stream.take(1),
    Stream.runCollect,
  );
  if (started.length === 0)
    return yield* ScriptActivationError.make({
      message: "The server ended script activation without confirming it.",
    });
  return undefined;
});

export function resumeScript(
  transport: Transport,
  instanceId: string,
  scriptId: string,
): Promise<void> {
  return Effect.runPromise(activateScript(transport, instanceId, scriptId));
}
