import type { ColumnSort } from "@tanstack/react-table";
import type { DataTableConfig } from "@/config/data-table";

export interface QueryKeys {
  page: string;
  perPage: string;
  sort: string;
}

export interface Option {
  label: string;
  value: string;
  count?: number;
  icon?: React.FC<React.SVGProps<SVGSVGElement>>;
}

export interface TableColumnMeta {
  label?: string;
  placeholder?: string;
  variant?: FilterVariant;
  options?: Option[];
  range?: [number, number];
  unit?: string;
  icon?: React.FC<React.SVGProps<SVGSVGElement>>;
  /** Titles each row card on narrow screens. Defaults to the first column. */
  primary?: boolean;
}

export type FilterVariant = DataTableConfig["filterVariants"][number];

export interface ExtendedColumnSort<TData> extends Omit<ColumnSort, "id"> {
  id: Extract<keyof TData, string>;
}
