"use client";

import { useTranslation } from "react-i18next";
import type { CellData, Column, RowData } from "@tanstack/react-table";
import {
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  EyeOff,
  X,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { dataTableFeatures } from "@/lib/data-table-features";
import { cn } from "@/lib/utils";

interface DataTableColumnHeaderProps<
  TData extends RowData,
  TValue extends CellData,
> extends React.ComponentProps<typeof DropdownMenuTrigger> {
  column: Column<typeof dataTableFeatures, TData, TValue>;
  label: string;
}

export function DataTableColumnHeader<
  TData extends RowData,
  TValue extends CellData,
>({
  column,
  label,
  className,
  ...props
}: DataTableColumnHeaderProps<TData, TValue>) {
  const { t } = useTranslation("common");
  if (!column.getCanSort() && !column.getCanHide()) {
    return <div className={cn(className)}>{label}</div>;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "-ml-1.5 flex h-8 items-center gap-1.5 rounded-md px-2 py-1.5 outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring data-popup-open:bg-accent",
          className,
        )}
        {...props}
      >
        {label}
        {column.getCanSort() &&
          (column.getIsSorted() === "desc" ? (
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
          ) : column.getIsSorted() === "asc" ? (
            <ChevronUp className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          ))}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-28">
        {column.getCanSort() && (
          <>
            <DropdownMenuCheckboxItem
              className="pl-2"
              checked={column.getIsSorted() === "asc"}
              closeOnClick
              onClick={() => {
                column.toggleSorting(false);
              }}
            >
              <ChevronUp className="text-muted-foreground" />
              {t("dataTable.columnHeader.asc")}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              className="pl-2"
              checked={column.getIsSorted() === "desc"}
              closeOnClick
              onClick={() => {
                column.toggleSorting(true);
              }}
            >
              <ChevronDown className="text-muted-foreground" />
              {t("dataTable.columnHeader.desc")}
            </DropdownMenuCheckboxItem>
            {column.getIsSorted() && (
              <DropdownMenuItem
                className="pl-2"
                onClick={() => {
                  column.clearSorting();
                }}
              >
                <X className="text-muted-foreground" />
                {t("dataTable.columnHeader.reset")}
              </DropdownMenuItem>
            )}
          </>
        )}
        {column.getCanHide() && (
          <DropdownMenuCheckboxItem
            className="pl-2"
            checked={!column.getIsVisible()}
            closeOnClick
            onClick={() => {
              column.toggleVisibility(false);
            }}
          >
            <EyeOff className="text-muted-foreground" />
            {t("dataTable.columnHeader.hide")}
          </DropdownMenuCheckboxItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
