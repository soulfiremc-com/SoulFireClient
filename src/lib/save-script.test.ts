import assert from "node:assert/strict";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Effect, Fiber } from "effect";
import { ScriptService } from "@/generated/soulfire/script_pb";
import { getScriptEditorRouteSession } from "@/stores/script-editor-route-session";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { saveScript } from "./save-script";
import { deferred } from "@/tests/deferred";

effectTest(
  "saving graph edits preserves an unseen server pause and accepts its canonical value",
  () =>
    Effect.gen(function* () {
      const editor = getScriptEditorRouteSession(
        undefined,
        "instance",
        "script",
      ).editor;
      editor.actions.markSaved(editor.actions.getScriptData(), "script");
      editor.actions.addNode("constant.number", { x: 10, y: 20 }, { value: 2 });
      const transport = createRouterTransport((router) => {
        router.service(ScriptService, {
          updateScript(request) {
            assert.equal(request.paused, undefined);
            return { script: { id: request.scriptId, paused: true } };
          },
        });
      });
      yield* saveScript(transport, "instance", editor, "Untitled");
      assert.equal(editor.document.get().paused, true);
      assert.equal(editor.document.get().lastSavedPaused, true);
      assert.equal(editor.document.get().isDirty, false);
    }),
);

effectTest(
  "saving an explicit pause edit retains a newer pause draft during acknowledgement",
  () =>
    Effect.gen(function* () {
      const editor = getScriptEditorRouteSession(
        undefined,
        "instance",
        "script",
      ).editor;
      // Start from a script that was saved as running.
      editor.actions.setPaused(false);
      editor.actions.markSaved(editor.actions.getScriptData(), "script");
      editor.actions.setPaused(true);
      const transport = createRouterTransport((router) => {
        router.service(ScriptService, {
          updateScript(request) {
            assert.equal(request.paused, true);
            editor.actions.setPaused(false);
            return { script: { id: request.scriptId, paused: true } };
          },
        });
      });
      yield* saveScript(transport, "instance", editor, "Untitled");
      assert.equal(editor.document.get().paused, false);
      assert.equal(editor.document.get().lastSavedPaused, true);
      assert.equal(editor.document.get().isDirty, true);
    }),
);

effectTest(
  "a second save updates the assigned ID before canonical navigation finishes",
  () =>
    Effect.gen(function* () {
      const session = getScriptEditorRouteSession(undefined, "instance", "new");
      const editor = session.editor;
      editor.actions.setScriptName("First save");
      const nodeId = editor.actions.addNode(
        "constant.number",
        { x: 10, y: 20 },
        { value: 1 },
      );
      const acknowledgement = deferred();
      const requestReceived = deferred();
      let creates = 0;
      let updates = 0;
      const transport = createRouterTransport((router) => {
        router.service(ScriptService, {
          createScript: (request) =>
            Effect.sync(() => {
              creates++;
              requestReceived.resolve();
            }).pipe(
              Effect.andThen(acknowledgement.await),
              Effect.as({
                script: {
                  id: "created-id",
                  name: request.name,
                  nodes: request.nodes,
                },
              }),
              runTestPromise,
            ),
          updateScript(request) {
            updates++;
            assert.equal(request.scriptId, "created-id");
            assert.equal(request.updateNodes, true);
            assert.equal(request.updateEdges, true);
            assert.equal(request.updateQuotas, true);
            return {
              script: {
                id: request.scriptId,
                ...(request.name !== undefined && { name: request.name }),
                nodes: request.nodes,
              },
            };
          },
        });
      });
      const firstSave = yield* Effect.forkChild(
        saveScript(transport, "instance", editor, "Untitled"),
      );
      yield* requestReceived.await;
      editor.actions.setScriptName("Newer edit");
      editor.actions.updateNodeData(nodeId, { value: 2 });
      acknowledgement.resolve();
      yield* Fiber.join(firstSave);
      assert.equal(session.scriptId, "new");
      assert.equal(editor.document.get().scriptId, "created-id");
      assert.equal(editor.document.get().isDirty, true);
      const persisted = yield* saveScript(
        transport,
        "instance",
        editor,
        "Untitled",
      );
      assert.equal(creates, 1);
      assert.equal(updates, 1);
      assert.equal(persisted.name, "Newer edit");
      assert.deepEqual(persisted.nodes[0]?.data["value"]?.kind, {
        case: "numberValue",
        value: 2,
      });
      assert.equal(editor.document.get().isDirty, false);
      assert.equal(
        getScriptEditorRouteSession(session, "instance", "created-id").editor,
        editor,
      );
    }),
);

effectTest(
  "failed creation leaves the draft available for a genuine create retry",
  () =>
    Effect.gen(function* () {
      const editor = getScriptEditorRouteSession(
        undefined,
        "instance",
        "new",
      ).editor;
      editor.actions.setScriptName("Retry");
      let attempts = 0;
      const transport = createRouterTransport((router) => {
        router.service(ScriptService, {
          createScript(request) {
            if (++attempts === 1)
              return runTestPromise(
                Effect.fail(new ConnectError("Unavailable", Code.Unavailable)),
              );
            return { script: { id: "retry-id", name: request.name } };
          },
        });
      });
      yield* Effect.flip(saveScript(transport, "instance", editor, "Untitled"));
      assert.equal(editor.document.get().scriptId, null);
      assert.equal(editor.document.get().isDirty, true);
      yield* saveScript(transport, "instance", editor, "Untitled");
      assert.equal(attempts, 2);
      assert.equal(editor.document.get().scriptId, "retry-id");
      assert.equal(editor.document.get().isDirty, false);
    }),
);

effectTest(
  "the first save of an untitled script keeps the editor clean and named",
  () =>
    Effect.gen(function* () {
      const editor = getScriptEditorRouteSession(
        undefined,
        "instance",
        "new",
      ).editor;
      editor.actions.setScriptName("");
      const names: string[] = [];
      const transport = createRouterTransport((router) => {
        router.service(ScriptService, {
          createScript(request) {
            names.push(request.name);
            return { script: { id: "created", name: request.name } };
          },
          updateScript(request) {
            names.push(request.name ?? "");
            return {
              script: { id: request.scriptId, name: request.name ?? "" },
            };
          },
        });
      });
      yield* saveScript(transport, "instance", editor, "Untitled");
      assert.equal(editor.document.get().scriptName, "Untitled");
      assert.equal(editor.document.get().isDirty, false);
      yield* saveScript(transport, "instance", editor, "Untitled");
      assert.deepEqual(names, ["Untitled", "Untitled"]);
    }),
);
