import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils.tsx";

/**
 * Heading of a group in a list, such as "Connected 3": a small pill with a
 * status icon, the group name, and how many items it holds.
 */
export function GroupPill({
  icon: Icon,
  iconClassName,
  label,
  total,
  level = 2,
}: {
  icon: LucideIcon;
  /** Color and motion of the icon, usually from the status it stands for. */
  iconClassName?: string;
  label: string;
  total: number;
  /** Heading level, so the pill fits the page outline. */
  level?: 2 | 3;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <Heading className="inline-flex items-center gap-1.5 self-start rounded-full border bg-card px-2.5 py-1 text-xs font-medium">
      <Icon aria-hidden="true" className={cn("size-3.5", iconClassName)} />
      {label}
      <span className="font-mono text-muted-foreground tabular-nums">
        {total}
      </span>
    </Heading>
  );
}
