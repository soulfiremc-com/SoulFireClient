import assert from "node:assert/strict";
import { Effect } from "effect";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import common from "../../../locales/en-US/common.json";
import { createScriptEditorSession } from "@/stores/script-editor-store";
import { effectTest } from "@/tests/effect-test";
import { ScriptEditorProvider } from "./ScriptEditorProvider";
import {
  ScriptCanvasBoundary,
  ScriptEditorBoundary,
  NodeTypesBoundary,
  type ScriptEditorBindings,
} from "./script-editor-bindings";

function MountedView() {
  return <strong>Mounted</strong>;
}

effectTest(
  "missing editor providers report the unavailable service before mounting the view",
  () =>
    Effect.gen(function* () {
      const i18n = createInstance();
      yield* Effect.promise(() =>
        i18n.init({ lng: "en", resources: { en: { common } } }),
      );
      const editor = createScriptEditorSession();
      const missing = renderToStaticMarkup(
        <I18nextProvider i18n={i18n}>
          <ScriptEditorBoundary view={MountedView} props={{}} />
          <NodeTypesBoundary view={MountedView} props={{}} />
          <ScriptEditorProvider session={editor}>
            <ScriptCanvasBoundary view={MountedView} props={{}} />
          </ScriptEditorProvider>
        </I18nextProvider>,
      );
      assert.equal(missing.includes("Mounted"), false);
      assert.equal(missing.match(/role="alert"/gu)?.length, 3);
      assert.ok(missing.includes(common.providerUnavailable.editor));
      assert.ok(missing.includes(common.providerUnavailable.nodeTypes));
    }),
);

effectTest(
  "an editor view receives the current session and its own props",
  () =>
    Effect.sync(() => {
      const editor = createScriptEditorSession();
      function View({
        editor: session,
        props,
      }: ScriptEditorBindings<{ label: string }>) {
        assert.equal(session, editor);
        return <strong>{props.label}</strong>;
      }
      const markup = renderToStaticMarkup(
        <ScriptEditorProvider session={editor}>
          <ScriptEditorBoundary view={View} props={{ label: "Editor ready" }} />
        </ScriptEditorProvider>,
      );
      assert.equal(markup, "<strong>Editor ready</strong>");
    }),
);
