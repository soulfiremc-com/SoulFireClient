"use client";

import { useTranslation } from "react-i18next";
import type { ReactTable, RowData } from "@tanstack/react-table";
import { Check, Settings2 } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { dataTableFeatures } from "@/lib/data-table-features";
import { cn } from "@/lib/utils";

interface DataTableViewOptionsProps<
  TData extends RowData,
> extends React.ComponentProps<typeof PopoverContent> {
  table: ReactTable<typeof dataTableFeatures, TData>;
  disabled?: boolean;
}

export function DataTableViewOptions<TData extends RowData>({
  table,
  disabled,
  ...props
}: DataTableViewOptionsProps<TData>) {
  const { t } = useTranslation("common");
  const columns = React.useMemo(
    () =>
      table
        .getAllColumns()
        .filter(
          (column) => column.accessorFn !== undefined && column.getCanHide(),
        ),
    [table],
  );

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="ml-auto h-8 font-normal"
            disabled={disabled}
          />
        }
      >
        <Settings2 className="text-muted-foreground" />
        {/* Phones show only the icon to keep the toolbar on one row. */}
        <span className="max-md:sr-only">{t("dataTable.view")}</span>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t("dataTable.toggleColumns")}
        className="w-44 p-0"
        {...props}
      >
        <Command>
          <CommandInput placeholder={t("dataTable.searchColumns")} />
          <CommandList>
            <CommandEmpty>{t("dataTable.noColumnsFound")}</CommandEmpty>
            <table.Subscribe source={table.atoms.columnVisibility}>
              {() => (
                <CommandGroup>
                  {columns.map((column) => (
                    <CommandItem
                      key={column.id}
                      onSelect={() => {
                        column.toggleVisibility(!column.getIsVisible());
                      }}
                    >
                      <span className="truncate">
                        {column.columnDef.meta?.label ?? column.id}
                      </span>
                      <Check
                        className={cn(
                          "ml-auto size-4 shrink-0",
                          column.getIsVisible() ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </table.Subscribe>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
