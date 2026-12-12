import type { ReactNode } from "react";
import { Sparkline } from "@/components/sparkline.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { cn } from "@/lib/utils.tsx";

/// A grid of stat tiles. Children are `StatTile`s.
export function StatTileGrid({
  children,
  className,
}: {
  children: ReactNode;
  /** Column rules that replace the default auto-fill grid. */
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3",
        className,
      )}
    >
      {children}
    </dl>
  );
}

/**
 * One labeled value. A trend adds a sparkline under the value, and a footer
 * adds a strip at the bottom for context such as the peak.
 */
export function StatTile({
  label,
  icon,
  tone,
  value,
  detail,
  trend,
  footer,
}: {
  label: string;
  icon?: ReactNode;
  tone?: string;
  value: ReactNode;
  detail?: ReactNode;
  trend?: readonly number[];
  footer?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 overflow-hidden bg-card pt-4",
        trend === undefined && "rounded-xl border",
        footer === undefined && "pb-3",
      )}
    >
      <dt className="flex items-center gap-2 px-4 text-sm font-medium text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </dt>
      <dd className="truncate px-4 text-2xl font-semibold tracking-tight tabular-nums">
        {value}
      </dd>
      {detail !== undefined && (
        <dd className="truncate px-4 text-xs text-muted-foreground">
          {detail}
        </dd>
      )}
      {trend !== undefined && (
        <dd className={cn("px-4 pt-1", tone)}>
          <Sparkline values={trend} />
        </dd>
      )}
      {footer !== undefined && (
        <dd className="mt-auto truncate px-4 pt-1 pb-3 text-xs text-muted-foreground tabular-nums">
          {footer}
        </dd>
      )}
    </div>
  );
}

export function StatTileSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn("h-20 w-full", className)} />;
}
