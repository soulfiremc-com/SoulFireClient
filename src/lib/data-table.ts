import type { Column, RowData } from "@tanstack/react-table";
import type { dataTableFeatures } from "@/lib/data-table-features";

/**
 * Width and pinning offsets of a data table column, as CSS lengths.
 * Table heads and cells style `data-pinned` as sticky with a background. Only
 * pinned cells get one, since an opaque cell would hide the row's hover and
 * selection colors.
 */
export function getColumnPinning<TData extends RowData>(
  column: Column<typeof dataTableFeatures, TData>,
) {
  const isPinned = column.getIsPinned();
  return {
    pinned: isPinned || undefined,
    width: `${column.getSize()}px`,
    start: isPinned === "start" ? `${column.getStart("start")}px` : undefined,
    end: isPinned === "end" ? `${column.getAfter("end")}px` : undefined,
  };
}
