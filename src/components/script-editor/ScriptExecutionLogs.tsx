import {
  ScriptEditorBoundary,
  type ScriptEditorBindings,
} from "@/components/script-editor/script-editor-bindings";
import { useSelector } from "@tanstack/react-store";
import { type ComponentProps, useCallback } from "react";
import { ExecutionLogs } from "./ExecutionLogs";
import { getNodeDisplayLabel, sameNodeLabels } from "./node-label";

export function ScriptExecutionLogs(
  props: Omit<ComponentProps<typeof ExecutionLogs>, "logs" | "getNodeLabel">,
) {
  return <ScriptEditorBoundary view={ScriptExecutionLogsView} props={props} />;
}

function ScriptExecutionLogsView({
  editor,
  props,
}: ScriptEditorBindings<
  Omit<ComponentProps<typeof ExecutionLogs>, "logs" | "getNodeLabel">
>) {
  const logs = useSelector(editor.execution, (state) => state.executionLogs);
  // Only label changes affect the log, not node moves.
  const nodes = useSelector(editor.document, (state) => state.nodes, {
    compare: sameNodeLabels,
  });
  const getNodeLabel = useCallback(
    (nodeId: string) => getNodeDisplayLabel(nodes, nodeId),
    [nodes],
  );
  return <ExecutionLogs {...props} logs={logs} getNodeLabel={getNodeLabel} />;
}
