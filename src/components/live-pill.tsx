import { useTranslation } from "react-i18next";
import { formatTimeOfDay } from "@/lib/format.ts";
import { cn } from "@/lib/utils.tsx";

/** Shows that live data keeps updating, with the time of the last update. */
export function LivePill({
  updatedAt,
  stale,
}: {
  updatedAt: number;
  /** True when the last refresh failed and the data may be out of date. */
  stale: boolean;
}) {
  const { t } = useTranslation("common");
  return (
    <span className="inline-flex shrink-0 items-center gap-2 rounded-full border bg-background px-2.5 py-1 font-mono text-xs tracking-wider text-muted-foreground uppercase">
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          stale ? "bg-warning-strong" : "bg-success motion-safe:animate-pulse",
        )}
      />
      {stale ? t("livePill.stale") : t("livePill.live")}
      <span aria-hidden="true">·</span>
      <time
        dateTime={new Date(updatedAt).toISOString()}
        className="tabular-nums"
      >
        {formatTimeOfDay(updatedAt)}
      </time>
    </span>
  );
}
