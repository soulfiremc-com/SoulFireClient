import { useTranslation } from "react-i18next";
import {
  type Cell,
  FlexRender,
  type ReactTable,
  type Row,
  type RowData,
  type TableState,
} from "@tanstack/react-table";
import { FilterXIcon } from "lucide-react";
import * as React from "react";
import { DataTableCardList } from "@/components/data-table/data-table-card-list";
import { DataTablePagination } from "@/components/data-table/data-table-pagination";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { getColumnPinning } from "@/lib/data-table";
import type { dataTableFeatures } from "@/lib/data-table-features";
import { cn } from "@/lib/utils";

/** What an empty table shows before it has any rows at all. */
export interface DataTableEmptyState {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

interface DataTableProps<
  TData extends RowData,
> extends React.ComponentProps<"div"> {
  table: ReactTable<typeof dataTableFeatures, TData>;
  actionBar?: React.ReactNode;
  emptyState?: DataTableEmptyState | undefined;
  onRowContextMenu?: ((e: React.MouseEvent, row: TData) => void) | undefined;
}

// Every slice that changes which rows, cells, or header states render.
function selectRenderedState(state: TableState<typeof dataTableFeatures>) {
  // TanStack Table types the global filter as any.
  const globalFilter: unknown = state.globalFilter;
  return {
    columnFilters: state.columnFilters,
    columnOrder: state.columnOrder,
    columnPinning: state.columnPinning,
    columnVisibility: state.columnVisibility,
    globalFilter,
    pagination: state.pagination,
    rowSelection: state.rowSelection,
    sorting: state.sorting,
  };
}

interface DataTableRowProps<TData extends RowData> {
  row: Row<typeof dataTableFeatures, TData>;
  cells: Cell<typeof dataTableFeatures, TData>[];
  selected: boolean;
  onRowContextMenu?: ((e: React.MouseEvent, row: TData) => void) | undefined;
}

// Rows only re-render when their data, cells, or selection change, so
// toggling one checkbox does not re-render every cell on the page.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React.memo drops the generic type parameter of the row component
const DataTableRow = React.memo(function DataTableRow<TData extends RowData>({
  row,
  cells,
  selected,
  onRowContextMenu,
}: DataTableRowProps<TData>) {
  return (
    <TableRow
      data-state={selected ? "selected" : undefined}
      onContextMenu={
        onRowContextMenu
          ? (e) => {
              onRowContextMenu(e, row.original);
            }
          : undefined
      }
    >
      {cells.map((cell) => {
        const pinning = getColumnPinning(cell.column);
        return (
          <TableCell
            key={cell.id}
            data-pinned={pinning.pinned}
            className="inset-s-(--column-start) inset-e-(--column-end) w-(--column-width)"
            style={{
              "--column-width": pinning.width,
              "--column-start": pinning.start,
              "--column-end": pinning.end,
            }}
          >
            <FlexRender cell={cell} />
          </TableCell>
        );
      })}
    </TableRow>
  );
}) as <TData extends RowData>(
  props: DataTableRowProps<TData>,
) => React.ReactNode;

export function DataTable<TData extends RowData>({
  table,
  actionBar,
  emptyState,
  onRowContextMenu,
  children,
  className,
  ...props
}: DataTableProps<TData>) {
  const isMobile = useIsMobile();
  return (
    <div
      className={cn("flex w-full flex-col gap-2.5 overflow-auto", className)}
      {...props}
    >
      {children}
      <table.Subscribe selector={selectRenderedState}>
        {() => {
          const rows = table.getRowModel().rows;
          // Without matching rows, selection counts and pages say nothing.
          if (table.getFilteredRowModel().rows.length === 0) {
            return (
              <DataTableEmpty
                state={
                  table.getCoreRowModel().rows.length === 0
                    ? emptyState
                    : "filtered"
                }
                onClearFilters={() => {
                  table.resetColumnFilters();
                  table.resetGlobalFilter();
                }}
              />
            );
          }
          return (
            <>
              {isMobile ? (
                <DataTableCardList
                  table={table}
                  rows={rows}
                  onRowContextMenu={onRowContextMenu}
                />
              ) : (
                <div className="overflow-hidden rounded-md border">
                  <Table>
                    <TableHeader>
                      {table.getHeaderGroups().map((headerGroup) => (
                        <TableRow key={headerGroup.id}>
                          {headerGroup.headers.map((header) => {
                            const pinning = getColumnPinning(header.column);
                            return (
                              <TableHead
                                key={header.id}
                                colSpan={header.colSpan}
                                data-pinned={pinning.pinned}
                                className="inset-s-(--column-start) inset-e-(--column-end) w-(--column-width)"
                                style={{
                                  "--column-width": pinning.width,
                                  "--column-start": pinning.start,
                                  "--column-end": pinning.end,
                                }}
                              >
                                {header.isPlaceholder ? null : (
                                  <FlexRender header={header} />
                                )}
                              </TableHead>
                            );
                          })}
                        </TableRow>
                      ))}
                    </TableHeader>
                    <TableBody>
                      {rows.map((row) => (
                        <DataTableRow
                          key={row.id}
                          row={row}
                          cells={row.getVisibleCells()}
                          selected={row.getIsSelected()}
                          onRowContextMenu={onRowContextMenu}
                        />
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              <DataTablePagination table={table} />
            </>
          );
        }}
      </table.Subscribe>
      {/* The action bar shows itself while rows are selected. */}
      {actionBar}
    </div>
  );
}

function DataTableEmpty({
  state,
  onClearFilters,
}: {
  state: DataTableEmptyState | "filtered" | undefined;
  onClearFilters: () => void;
}) {
  const { t } = useTranslation("common");
  const content =
    state === "filtered"
      ? {
          icon: <FilterXIcon />,
          title: t("dataTable.noMatches.title"),
          description: t("dataTable.noMatches.description"),
          action: (
            <Button variant="outline" size="sm" onClick={onClearFilters}>
              {t("dataTable.clearFilters")}
            </Button>
          ),
        }
      : (state ?? { title: t("dataTable.noResults") });

  return (
    <div className="rounded-lg border border-dashed">
      <Empty className="px-4 py-8">
        <EmptyHeader>
          {content.icon !== undefined && (
            <EmptyMedia variant="icon">{content.icon}</EmptyMedia>
          )}
          <EmptyTitle>{content.title}</EmptyTitle>
          {content.description !== undefined && (
            <EmptyDescription>{content.description}</EmptyDescription>
          )}
        </EmptyHeader>
        {content.action !== undefined && (
          <EmptyContent>{content.action}</EmptyContent>
        )}
      </Empty>
    </div>
  );
}
