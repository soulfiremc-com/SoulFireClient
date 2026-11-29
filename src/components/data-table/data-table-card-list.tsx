import { useTranslation } from "react-i18next";
import {
  type Cell,
  FlexRender,
  type ReactTable,
  type Row,
  type RowData,
} from "@tanstack/react-table";
import * as React from "react";
import type { dataTableFeatures } from "@/lib/data-table-features";
import { type CardLayout, getCardLayout } from "@/lib/data-table-state";

interface DataTableCardListProps<TData extends RowData> {
  table: ReactTable<typeof dataTableFeatures, TData>;
  rows: Row<typeof dataTableFeatures, TData>[];
  onRowContextMenu?: ((e: React.MouseEvent, row: TData) => void) | undefined;
}

/**
 * Shows each row as a card for narrow screens, built from the same column
 * definitions as the table.
 */
export function DataTableCardList<TData extends RowData>({
  table,
  rows,
  onRowContextMenu,
}: DataTableCardListProps<TData>) {
  const { t } = useTranslation("common");
  // The table memoizes this list, so the layout only changes with visibility.
  const visibleColumns = table.getVisibleLeafColumns();
  const layout = React.useMemo(
    () =>
      getCardLayout(
        visibleColumns.map((column) => ({
          id: column.id,
          hasValue: column.accessorFn !== undefined,
          primary: column.columnDef.meta?.primary === true,
        })),
      ),
    [visibleColumns],
  );
  const leadingHeaders = (table.getHeaderGroups().at(-1)?.headers ?? []).filter(
    (header) => layout.leading.includes(header.column.id),
  );

  return (
    <div className="flex flex-col gap-2">
      {leadingHeaders.length > 0 && (
        <div className="flex items-center gap-2 px-3 text-sm text-muted-foreground">
          {leadingHeaders.map((header) => (
            <FlexRender key={header.id} header={header} />
          ))}
          <span aria-hidden>{t("dataTable.selectAll")}</span>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <DataTableCard
            key={row.id}
            row={row}
            cells={row.getVisibleCells()}
            layout={layout}
            selected={row.getIsSelected()}
            onRowContextMenu={onRowContextMenu}
          />
        ))}
      </ul>
    </div>
  );
}

interface DataTableCardProps<TData extends RowData> {
  row: Row<typeof dataTableFeatures, TData>;
  cells: Cell<typeof dataTableFeatures, TData>[];
  layout: CardLayout;
  selected: boolean;
  onRowContextMenu?: ((e: React.MouseEvent, row: TData) => void) | undefined;
}

// Cards only re-render when their data, cells, or selection change.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React.memo drops the generic type parameter of the card component
const DataTableCard = React.memo(function DataTableCard<TData extends RowData>({
  row,
  cells,
  layout,
  selected,
  onRowContextMenu,
}: DataTableCardProps<TData>) {
  const cellsOf = (ids: string[]) =>
    ids.flatMap((id) => cells.filter((cell) => cell.column.id === id));
  const titleCell = cells.find((cell) => cell.column.id === layout.title);
  // Empty values would only add a label with nothing next to it.
  const fieldCells = cellsOf(layout.fields).filter((cell) => {
    const value = cell.getValue();
    return value !== undefined && value !== null && value !== "";
  });

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the context menu repeats actions that the card's buttons and the action bar also offer
    <li
      data-state={selected ? "selected" : undefined}
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 data-[state=selected]:bg-muted"
      onContextMenu={
        onRowContextMenu
          ? (e) => {
              onRowContextMenu(e, row.original);
            }
          : undefined
      }
    >
      <div className="flex min-h-8 min-w-0 items-center gap-2">
        {cellsOf(layout.leading).map((cell) => (
          <div key={cell.id} className="shrink-0">
            <FlexRender cell={cell} />
          </div>
        ))}
        <div className="min-w-0 flex-1 font-medium wrap-anywhere">
          {titleCell && <FlexRender cell={titleCell} />}
        </div>
        {cellsOf(layout.trailing).map((cell) => (
          <div key={cell.id} className="shrink-0">
            <FlexRender cell={cell} />
          </div>
        ))}
      </div>
      {fieldCells.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-sm">
          {fieldCells.map((cell) => (
            <React.Fragment key={cell.id}>
              <dt className="font-mono text-xs tracking-wider text-muted-foreground uppercase">
                {cell.column.columnDef.meta?.label ?? cell.column.id}
              </dt>
              <dd className="min-w-0 wrap-anywhere">
                <FlexRender cell={cell} />
              </dd>
            </React.Fragment>
          ))}
        </dl>
      )}
    </li>
  );
}) as <TData extends RowData>(
  props: DataTableCardProps<TData>,
) => React.ReactNode;
