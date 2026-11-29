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
  value,
  detail,
  trend,
  footer,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  trend?: readonly number[];
  footer?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 overflow-hidden rounded-xl border bg-card pt-3",
        footer === undefined && "pb-3",
      )}
    >
      <dt className="truncate px-3 font-mono text-xs tracking-wider text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="truncate px-3 font-mono text-xl font-semibold tabular-nums">
        {value}
      </dd>
      {detail !== undefined && (
        <dd className="truncate px-3 text-xs text-muted-foreground">
          {detail}
        </dd>
      )}
      {trend !== undefined && (
        <dd className="px-3 pt-1">
          <Sparkline values={trend} />
        </dd>
      )}
      {footer !== undefined && (
        <dd className="mt-auto truncate border-t bg-muted/40 px-3 py-1.5 font-mono text-xs text-muted-foreground tabular-nums">
          {footer}
        </dd>
      )}
    </div>
  );
}

export function StatTileSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn("h-20 w-full rounded-xl", className)} />;
}
