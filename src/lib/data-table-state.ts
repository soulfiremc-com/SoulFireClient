import type {
  ColumnFiltersState,
  PaginationState,
  RowSelectionState,
} from "@tanstack/react-table";
import type { TableColumnMeta } from "@/types/data-table";

import { Number as Num, Record as Rec } from "effect";

export function getTablePagination(
  page: number,
  pageSize: number,
  defaultPageSize = 10,
): PaginationState {
  const validDefault =
    Number.isSafeInteger(defaultPageSize) && defaultPageSize > 0
      ? defaultPageSize
      : 10;
  return {
    pageIndex: Number.isSafeInteger(page) && page > 0 ? page - 1 : 0,
    pageSize:
      Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : validDefault,
  };
}

export function getValidPageIndex(pageIndex: number, pageCount: number) {
  return Num.between(pageCount, { minimum: 0, maximum: pageIndex })
    ? 0
    : pageIndex;
}

export function getTableColumnFilters(
  values: Record<string, string | string[] | null>,
  columns: readonly { id?: string; meta?: TableColumnMeta }[],
): ColumnFiltersState {
  return Rec.toEntries(values).flatMap(([id, value]) => {
    if (value === null) return [];
    const variant = columns.find((column) => column.id === id)?.meta?.variant;
    return [
      {
        id,
        value:
          typeof value === "string" &&
          (variant === "range" || variant === "dateRange")
            ? value.split(",")
            : value,
      },
    ];
  });
}

interface SelectableTable {
  getFilteredRowModel: () => {
    flatRows: readonly { id: string; getCanSelect: () => boolean }[];
  };
  setRowSelection: (
    updater: (old: RowSelectionState) => RowSelectionState,
  ) => void;
}

/**
 * Selects or clears every row that passes the current filters. Rows hidden by
 * a filter keep their state, so "select all" never picks rows the user cannot
 * see.
 */
export function setFilteredRowsSelected(
  table: SelectableTable,
  selected: boolean,
) {
  const ids = table
    .getFilteredRowModel()
    .flatRows.filter((row) => row.getCanSelect())
    .map((row) => row.id);
  table.setRowSelection((old) => {
    if (selected) {
      const next: RowSelectionState = { ...old };
      for (const id of ids) next[id] = true;
      return next;
    }
    const cleared = new Set(ids);
    return Rec.fromEntries(
      Rec.toEntries(old).filter(([id]) => !cleared.has(id)),
    );
  });
}

export interface CardLayoutColumn {
  id: string;
  /** Display columns, such as selection and row actions, have no value. */
  hasValue: boolean;
  primary: boolean;
}

export interface CardLayout {
  /** Display columns before the first value column, such as selection. */
  leading: string[];
  title: string | undefined;
  /** Display columns after the first value column, such as row actions. */
  trailing: string[];
  /** Value columns shown as label and value pairs under the title. */
  fields: string[];
}

/**
 * Splits the visible columns into the parts of a row card. The title is the
 * column marked as primary, or the first column with a value.
 */
export function getCardLayout(
  columns: readonly CardLayoutColumn[],
): CardLayout {
  const valueColumns = columns.filter((column) => column.hasValue);
  const title = (
    valueColumns.find((column) => column.primary) ?? valueColumns[0]
  )?.id;
  const firstValueIndex = columns.findIndex((column) => column.hasValue);
  const displayColumns = columns.flatMap((column, index) =>
    column.hasValue ? [] : [{ id: column.id, index }],
  );
  const isLeading = (index: number) =>
    firstValueIndex === -1 || index < firstValueIndex;
  return {
    leading: displayColumns
      .filter((column) => isLeading(column.index))
      .map((column) => column.id),
    title,
    trailing: displayColumns
      .filter((column) => !isLeading(column.index))
      .map((column) => column.id),
    fields: valueColumns
      .filter((column) => column.id !== title)
      .map((column) => column.id),
  };
}
