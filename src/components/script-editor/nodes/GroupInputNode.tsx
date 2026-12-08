import { type NodeProps, Position } from "@xyflow/react";
import { ArrowRightFromLine } from "lucide-react";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { cn } from "@/lib/utils";
import { GROUP_INTERFACE_NODE_WIDTH } from "@/lib/script-node-layout";
import { PortHandle } from "./PortHandle";
import { getHandleShape, getPortColor, type PortType } from "./types";

export interface GroupInputNodeData {
  /** Output sockets that map to the group's external inputs */
  outputs?: { id: string; type: PortType; label: string }[];
  [key: string]: unknown;
}

interface GroupInputNodeProps extends NodeProps {
  data: GroupInputNodeData;
}

/**
 * Group Input Node - Defines the inputs of a node group from inside.
 * Blender-style: This node exposes values passed into the group.
 */
function GroupInputNodeComponent({ data, selected }: GroupInputNodeProps) {
  const { t } = useTranslation("instance");
  const outputs = data.outputs ?? [];

  return (
    <div
      className={cn(
        "w-(--node-width) rounded-lg border-2 bg-card shadow-md",
        "border-success/50",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
      style={{ "--node-width": `${GROUP_INTERFACE_NODE_WIDTH}px` }}
    >
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-border/50 bg-success/10 px-3 py-2">
        <ArrowRightFromLine className="size-4 text-success" />
        <span className="text-sm font-medium">
          {t("scripts.editor.layoutNodes.groupInput.label")}
        </span>
      </div>

      {/* Output ports */}
      {outputs.length > 0 && (
        <div className="p-1">
          {outputs.map((output) => {
            const handleShape = getHandleShape(output.type);
            return (
              <div
                key={output.id}
                className="flex items-center justify-end gap-2 py-1 pl-4"
              >
                <span
                  className="min-w-0 truncate text-xs text-muted-foreground"
                  title={output.label}
                >
                  {output.label}
                </span>
                <PortHandle
                  type="source"
                  position={Position.Right}
                  id={output.id}
                  color={getPortColor(output.type)}
                  shape={handleShape}
                  className="shrink-0"
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Empty state */}
      {outputs.length === 0 && (
        <Empty className="border-0 p-3">
          <EmptyHeader className="gap-1">
            <EmptyTitle className="text-xs text-muted-foreground">
              {t("scripts.editor.group.noInputs")}
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}

export const GroupInputNode = memo(GroupInputNodeComponent);
