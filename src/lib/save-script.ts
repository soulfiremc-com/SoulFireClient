import { createRpcClient } from "@/lib/rpc";
import { Effect } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import type { Transport } from "@connectrpc/connect";
import { ScriptService } from "@/generated/soulfire/script_pb";
import { edgesToProto, nodesToProto } from "@/lib/script-service";
import type { createScriptEditorSession } from "@/stores/script-editor-store";

type ScriptEditorSession = ReturnType<typeof createScriptEditorSession>;

/** The server answered a save without the saved script. */
export class MissingSavedScriptError extends TaggedFailure<
  MissingSavedScriptError,
  { readonly brand: unique symbol }
>()("MissingSavedScriptError", {}) {
  override get message() {
    return "The server did not return the saved script.";
  }
}

/**
 * Saves the editor's script: it creates the script on the first save and
 * updates it afterwards, then marks the saved snapshot as clean.
 */
export const saveScript = Effect.fn("saveScript")(function* (
  transport: Transport,
  instanceId: string,
  editor: ScriptEditorSession,
  defaultName: string,
) {
  const { scriptId, lastSavedPaused } = editor.document.get();
  const snapshot = editor.actions.getScriptData();
  const client = createRpcClient(ScriptService, transport);
  // The server rejects an empty name, so an untitled script saves as the
  // default name.
  const name = snapshot.name || defaultName;
  const content = {
    instanceId,
    name,
    description: snapshot.description,
    nodes: nodesToProto(snapshot.nodes),
    edges: edgesToProto(snapshot.edges),
    // Graph edits must not resume a script paused by another client.
    ...(scriptId && snapshot.paused === lastSavedPaused
      ? {}
      : { paused: snapshot.paused }),
    ...(snapshot.quotas && { quotas: snapshot.quotas }),
  };
  const result = yield* scriptId
    ? client.updateScript({
        ...content,
        scriptId,
        updateNodes: true,
        updateEdges: true,
        updateQuotas: true,
      })
    : client.createScript(content);
  if (!result.script) return yield* MissingSavedScriptError.make({});
  // Show the saved name, unless the user renamed the script during the save.
  if (
    name !== snapshot.name &&
    editor.document.get().scriptName === snapshot.name
  )
    editor.actions.setScriptName(name);
  editor.actions.markSaved(
    { ...snapshot, name },
    result.script.id,
    result.script.paused,
  );
  return result.script;
});
