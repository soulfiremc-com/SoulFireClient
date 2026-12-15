import { ProviderUnavailable } from "@/components/providers/provider-unavailable";
import { type ComponentType, use } from "react";
import type { ScriptEditorSession } from "@/stores/script-editor-store";
import { ScriptEditorContext } from "./script-editor-context";
import {
  NodeTypesContext,
  type NodeTypesContextValue,
} from "./node-types-context";

export interface ScriptEditorBindings<P extends object = object> {
  editor: ScriptEditorSession;
  props: P;
}
export interface NodeTypesBindings<P extends object = object> {
  nodeRegistry: NodeTypesContextValue;
  props: P;
}
export type ScriptCanvasBindings<P extends object = object> =
  ScriptEditorBindings<P> & NodeTypesBindings<P>;

// Mount the view only when its stores are available. This keeps subscriptions
// out of the error path, even if a provider is removed during a hot update.
interface BoundaryProps<P, Bindings> {
  view: ComponentType<Bindings>;
  props: P;
}

export function ScriptEditorBoundary<P extends object>({
  view: View,
  props,
}: BoundaryProps<P, ScriptEditorBindings<P>>) {
  const editor = use(ScriptEditorContext);
  if (!editor) return <ProviderUnavailable name="editor" />;
  return <View editor={editor} props={props} />;
}

export function NodeTypesBoundary<P extends object>({
  view: View,
  props,
}: BoundaryProps<P, NodeTypesBindings<P>>) {
  const nodeRegistry = use(NodeTypesContext);
  if (!nodeRegistry) return <ProviderUnavailable name="nodeTypes" />;
  return <View nodeRegistry={nodeRegistry} props={props} />;
}

export function ScriptCanvasBoundary<P extends object>({
  view: View,
  props,
}: BoundaryProps<P, ScriptCanvasBindings<P>>) {
  const editor = use(ScriptEditorContext);
  const nodeRegistry = use(NodeTypesContext);
  if (!editor) return <ProviderUnavailable name="editor" />;
  if (!nodeRegistry) return <ProviderUnavailable name="nodeTypes" />;
  return <View editor={editor} nodeRegistry={nodeRegistry} props={props} />;
}
