import { type Context, createContext, use } from "react";
import type { ScriptEditorSession } from "@/stores/script-editor-store";

type ScriptEditorContextValue = Context<ScriptEditorSession | null>;

// Hot updates re-run this module. Reuse the context so mounted providers and
// re-imported consumers keep matching each other.
export const ScriptEditorContext: ScriptEditorContextValue =
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unsafe-member-access -- Vite types hot module data as any; it keeps the context object from the previous module instance
  (import.meta.hot?.data.context as ScriptEditorContextValue | undefined) ??
  createContext<ScriptEditorSession | null>(null);
// oxlint-disable-next-line typescript/no-unsafe-member-access -- Vite types hot module data as any
if (import.meta.hot) import.meta.hot.data.context = ScriptEditorContext;

export function useScriptEditor() {
  const session = use(ScriptEditorContext);
  if (!session) {
    // oxlint-disable-next-line effect-native/no-throw -- React must surface a missing provider during render to the nearest error boundary.
    throw new Error("Script editor session is missing");
  }
  return session;
}
