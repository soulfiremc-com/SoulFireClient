import { Handle } from "@xyflow/react";
import { cn } from "@/lib/utils";
import type { HandleShape } from "./types";

/**
 * Colors a port green or red while a wire hovers it, and gives touch screens a
 * larger target than the small visible dot.
 */
const HANDLE_FEEDBACK_CLASS =
  "[&.connectingto.valid]:ring-2 [&.connectingto.valid]:ring-success [&.connectingto:not(.valid)]:ring-2 [&.connectingto:not(.valid)]:ring-destructive pointer-coarse:before:absolute pointer-coarse:before:-inset-3 pointer-coarse:before:content-['']";

type PortHandleProps = React.ComponentProps<typeof Handle> & {
  /** Port color from the server or the type defaults. */
  color: string;
  shape: HandleShape;
  /** Multi-input ports render as a wider pill. */
  multiInput?: boolean | undefined;
  /** Pin the handle to the node edge instead of placing it in the row. */
  docked?: boolean | undefined;
};

/**
 * A script editor port. Square and diamond ports, which carry execution flow,
 * are larger than circular data ports.
 */
export function PortHandle({
  color,
  shape,
  multiInput,
  docked,
  className,
  ...props
}: PortHandleProps) {
  const squared = shape === "square" || shape === "diamond";
  return (
    <Handle
      {...props}
      className={cn(
        "transform-none border-2 border-background bg-(--port-color) transition-transform hover:scale-125",
        multiInput
          ? "h-2 w-4 rounded-full"
          : squared
            ? "size-2.5 rounded-xs"
            : "size-2 rounded-full",
        docked ? "absolute top-1/2 -translate-y-1/2" : "relative top-0",
        HANDLE_FEEDBACK_CLASS,
        className,
      )}
      style={{ "--port-color": color }}
    />
  );
}
