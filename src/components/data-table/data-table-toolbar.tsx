"use client";

import { useTranslation } from "react-i18next";
import type { Column, ReactTable, RowData } from "@tanstack/react-table";
import { ListFilterIcon, X } from "lucide-react";
import * as React from "react";

import { DataTableDateFilter } from "@/components/data-table/data-table-date-filter";
import { DataTableFacetedFilter } from "@/components/data-table/data-table-faceted-filter";
import { DataTableSliderFilter } from "@/components/data-table/data-table-slider-filter";
import { DataTableViewOptions } from "@/components/data-table/data-table-view-options";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useDebouncedCallback } from "@/hooks/use-debounced-callback";
import { useIsMobile } from "@/hooks/use-mobile";
import type { dataTableFeatures } from "@/lib/data-table-features";
import { cn } from "@/lib/utils";

interface DataTableToolbarProps<
  TData extends RowData,
> extends React.ComponentProps<"div"> {
  table: ReactTable<typeof dataTableFeatures, TData>;
}

export function DataTableToolbar<TData extends RowData>({
  table,
  children,
  className,
  ...props
}: DataTableToolbarProps<TData>) {
  const { t } = useTranslation("common");
  const columns = React.useMemo(
    () => table.getAllColumns().filter((column) => column.getCanFilter()),
    [table],
  );

  const isMobile = useIsMobile();

  const onReset = React.useCallback(() => {
    table.resetColumnFilters();
  }, [table]);

  if (isMobile) {
    // Phones keep one text filter in view and move the rest into a popover,
    // so the toolbar does not grow to several rows of filters. The primary
    // column's filter wins, since it filters what titles each row card.
    const textColumns = columns.filter(
      (column) => column.columnDef.meta?.variant === "text",
    );
    const searchColumn =
      textColumns.find((column) => column.columnDef.meta?.primary === true) ??
      textColumns[0];
    const otherColumns = columns.filter(
      (column) => column !== searchColumn && hasFilterControl(column),
    );
    return (
      <div
        role="toolbar"
        aria-orientation="horizontal"
        className={cn("flex w-full flex-col gap-2 p-1", className)}
        {...props}
      >
        <div className="flex w-full items-center gap-2">
          {searchColumn && (
            <div className="min-w-0 flex-1">
              <DataTableToolbarFilterSubscription
                table={table}
                column={searchColumn}
                stacked
              />
            </div>
          )}
          {otherColumns.length > 0 && (
            <DataTableFiltersPopover
              table={table}
              columns={otherColumns}
              onReset={onReset}
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {children}
          <DataTableViewOptions table={table} align="end" />
        </div>
      </div>
    );
  }

  return (
    <div
      role="toolbar"
      aria-orientation="horizontal"
      className={cn(
        "flex w-full flex-wrap items-start justify-between gap-2 p-1",
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 flex-1 basis-72 flex-wrap items-center gap-2">
        {columns.map((column) => (
          <DataTableToolbarFilterSubscription
            key={column.id}
            table={table}
            column={column}
          />
        ))}
        <table.Subscribe source={table.atoms.columnFilters}>
          {(columnFilters) =>
            columnFilters.length > 0 ? (
              <Button
                aria-label={t("dataTable.resetFilters")}
                variant="outline"
                size="sm"
                className="border-dashed"
                onClick={onReset}
              >
                <X />
                {t("dataTable.reset")}
              </Button>
            ) : null
          }
        </table.Subscribe>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <DataTableViewOptions table={table} align="end" />
      </div>
    </div>
  );
}

function hasFilterControl<TData extends RowData>(
  column: Column<typeof dataTableFeatures, TData>,
) {
  const variant = column.columnDef.meta?.variant;
  return variant !== undefined && variant !== "boolean";
}

interface DataTableFiltersPopoverProps<TData extends RowData> {
  table: ReactTable<typeof dataTableFeatures, TData>;
  columns: Column<typeof dataTableFeatures, TData>[];
  onReset: () => void;
}

function DataTableFiltersPopover<TData extends RowData>({
  table,
  columns,
  onReset,
}: DataTableFiltersPopoverProps<TData>) {
  const { t } = useTranslation("common");
  const titleId = React.useId();

  return (
    <table.Subscribe source={table.atoms.columnFilters}>
      {(columnFilters) => {
        const activeCount = columnFilters.filter((filter) =>
          columns.some((column) => column.id === filter.id),
        ).length;
        return (
          <Popover>
            <PopoverTrigger
              render={
                <Button variant="outline" size="sm" className="font-normal" />
              }
            >
              <ListFilterIcon className="text-muted-foreground" />
              {t("dataTable.filters")}
              {activeCount > 0 && (
                <Badge
                  variant="secondary"
                  className="h-[18.24px] rounded-xs px-1.25 font-mono text-3xs font-normal"
                >
                  {activeCount}
                </Badge>
              )}
            </PopoverTrigger>
            <PopoverContent
              aria-labelledby={titleId}
              align="end"
              className="flex w-72 max-w-(--available-width) flex-col gap-3 p-3"
            >
              <h4 id={titleId} className="leading-none font-medium">
                {t("dataTable.filters")}
              </h4>
              <div className="flex flex-col items-start gap-2">
                {columns.map((column) => (
                  <DataTableToolbarFilterSubscription
                    key={column.id}
                    table={table}
                    column={column}
                    stacked
                  />
                ))}
              </div>
              {columnFilters.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={onReset}
                >
                  <X />
                  {t("dataTable.resetFilters")}
                </Button>
              )}
            </PopoverContent>
          </Popover>
        );
      }}
    </table.Subscribe>
  );
}

interface DataTableToolbarFilterSubscriptionProps<TData extends RowData> {
  table: ReactTable<typeof dataTableFeatures, TData>;
  column: Column<typeof dataTableFeatures, TData>;
  stacked?: boolean;
}

// Each filter re-renders only when its own value changes.
function DataTableToolbarFilterSubscription<TData extends RowData>({
  table,
  column,
  stacked = false,
}: DataTableToolbarFilterSubscriptionProps<TData>) {
  return (
    <table.Subscribe
      source={table.atoms.columnFilters}
      selector={(filters) =>
        filters.find((filter) => filter.id === column.id)?.value
      }
    >
      {() => <DataTableToolbarFilter column={column} stacked={stacked} />}
    </table.Subscribe>
  );
}

const TEXT_FILTER_DEBOUNCE_MS = 150;

interface DataTableToolbarFilterProps<TData extends RowData> {
  column: Column<typeof dataTableFeatures, TData>;
  /** Fills the width of a stacked layout, such as the phone toolbar. */
  stacked: boolean;
}

function DataTableToolbarFilter<TData extends RowData>({
  column,
  stacked,
}: DataTableToolbarFilterProps<TData>) {
  const columnMeta = column.columnDef.meta;
  if (!columnMeta?.variant) return null;

  switch (columnMeta.variant) {
    case "text": {
      return (
        <DataTableTextFilter
          label={columnMeta.label ?? column.id}
          placeholder={columnMeta.placeholder ?? columnMeta.label}
          value={filterText(column.getFilterValue())}
          onValueChange={(value) => {
            column.setFilterValue(value);
          }}
          className={stacked ? "h-8 w-full" : "h-8 w-56"}
        />
      );
    }

    case "number": {
      return (
        <div className={cn("relative", stacked && "w-full")}>
          <DataTableTextFilter
            type="number"
            inputMode="numeric"
            label={columnMeta.label ?? column.id}
            placeholder={columnMeta.placeholder ?? columnMeta.label}
            value={filterText(column.getFilterValue())}
            onValueChange={(value) => {
              column.setFilterValue(value);
            }}
            className={cn(
              "h-8",
              stacked ? "w-full" : "w-36",
              columnMeta.unit && "pr-8",
            )}
          />
          {columnMeta.unit && (
            <span className="absolute inset-y-0 right-0 flex items-center rounded-r-md bg-accent px-2 text-sm text-muted-foreground">
              {columnMeta.unit}
            </span>
          )}
        </div>
      );
    }

    case "range": {
      return (
        <DataTableSliderFilter
          column={column}
          title={columnMeta.label ?? column.id}
        />
      );
    }

    case "date":
    case "dateRange": {
      return (
        <DataTableDateFilter
          column={column}
          title={columnMeta.label ?? column.id}
          multiple={columnMeta.variant === "dateRange"}
        />
      );
    }

    case "select":
    case "multiSelect": {
      return (
        <DataTableFacetedFilter
          column={column}
          title={columnMeta.label ?? column.id}
          options={columnMeta.options ?? []}
          multiple={columnMeta.variant === "multiSelect"}
        />
      );
    }

    case "boolean":
    default: {
      return null;
    }
  }
}

interface DataTableTextFilterProps extends Omit<
  React.ComponentProps<typeof Input>,
  "value" | "onChange"
> {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
}

// Keeps keystrokes local and filters the rows once typing pauses.
function DataTableTextFilter({
  label,
  value,
  onValueChange,
  ...props
}: DataTableTextFilterProps) {
  const [draft, setDraft] = React.useState(value);
  const [prevValue, setPrevValue] = React.useState(value);
  const debouncedChange = useDebouncedCallback(
    onValueChange,
    TEXT_FILTER_DEBOUNCE_MS,
  );

  // Follow outside changes, such as Reset.
  if (value !== prevValue) {
    setPrevValue(value);
    setDraft(value);
  }

  return (
    <Input
      aria-label={label}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
        debouncedChange(event.target.value);
      }}
      {...props}
    />
  );
}

function filterText(value: unknown): string {
  return typeof value === "string" ? value : "";
}
