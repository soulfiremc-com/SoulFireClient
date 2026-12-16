import { StoryError } from "@/stories-support/run-story-effect";
import { Effect } from "effect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ColumnDef } from "@tanstack/react-table";
import { SettingsIcon, TextIcon } from "lucide-react";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { expect, waitFor, within } from "storybook/test";
import { DataTable } from "@/components/data-table/data-table";
import {
  DataTableActionBar,
  DataTableActionBarSelection,
} from "@/components/data-table/data-table-action-bar";
import { DataTableColumnHeader } from "@/components/data-table/data-table-column-header";
import {
  SelectAllHeader,
  SelectRowHeader,
} from "@/components/data-table/data-table-selects";
import { DataTableToolbar } from "@/components/data-table/data-table-toolbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useDataTable } from "@/hooks/use-data-table";
import type { dataTableFeatures } from "@/lib/data-table-features";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

interface DemoAccount {
  id: string;
  type: "online" | "offline";
  name: string;
  address: string;
}

const ROW_COUNT = 2000;

const rows: DemoAccount[] = Array.from({ length: ROW_COUNT }, (_, index) => ({
  id: `account-${index}`,
  type: index % 3 === 0 ? "offline" : "online",
  name: `Bot_${String(index).padStart(4, "0")}`,
  address: `10.0.${Math.floor(index / 256)}.${index % 256}:25565`,
}));

const columns: ColumnDef<typeof dataTableFeatures, DemoAccount>[] = [
  {
    id: "select",
    header: SelectAllHeader,
    cell: SelectRowHeader,
    size: 32,
    enableSorting: false,
    enableHiding: false,
  },
  {
    id: "type",
    accessorKey: "type",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} label="Type" />
    ),
    cell: ({ cell }) => (
      <Badge variant="outline">{cell.getValue<string>()}</Badge>
    ),
    meta: {
      label: "Type",
      variant: "multiSelect",
      options: [
        { label: "Online", value: "online" },
        { label: "Offline", value: "offline" },
      ],
    },
    filterFn: "arrHas",
    enableColumnFilter: true,
  },
  {
    id: "name",
    accessorKey: "name",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} label="Name" />
    ),
    meta: {
      label: "Name",
      placeholder: "Search names...",
      variant: "text",
      icon: TextIcon,
      primary: true,
    },
    enableColumnFilter: true,
  },
  {
    id: "address",
    accessorKey: "address",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} label="Address" />
    ),
    meta: { label: "Address" },
  },
  {
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: () => (
      <Tooltip>
        <TooltipTrigger
          render={<Button variant="ghost" size="icon" className="size-8" />}
        >
          <SettingsIcon className="size-4" />
          <span className="sr-only">Open settings</span>
        </TooltipTrigger>
        <TooltipContent>Open settings</TooltipContent>
      </Tooltip>
    ),
    size: 48,
    enableSorting: false,
    enableHiding: false,
  },
];

function LargeTable({ data = rows }: { data?: DemoAccount[] }) {
  const { table } = useDataTable({
    data,
    columns,
    initialState: { pagination: { pageIndex: 0, pageSize: 50 } },
    getRowId: (row) => row.id,
  });

  return (
    <DataTable
      table={table}
      emptyState={{
        title: "No accounts yet",
        description: "Add accounts to get started.",
      }}
      actionBar={
        <DataTableActionBar table={table}>
          <DataTableActionBarSelection table={table} />
        </DataTableActionBar>
      }
    >
      <DataTableToolbar table={table} />
    </DataTable>
  );
}

const meta = {
  title: "Data table/Large table",
  component: LargeTable,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <NuqsTestingAdapter>
        <div className="p-4">
          <Story />
        </div>
      </NuqsTestingAdapter>
    ),
  ],
} satisfies Meta<typeof LargeTable>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SelectAndFilter: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const rowCheckboxes = yield* perform(() =>
      canvas.findAllByRole("checkbox", {
        name: "Select row",
      }),
    );
    yield* perform(() => expect(rowCheckboxes).toHaveLength(50));

    const secondRow = yield* Effect.fromNullishOr(rowCheckboxes[1]).pipe(
      Effect.mapError(() =>
        StoryError.make({ message: "The table did not render a second row" }),
      ),
    );
    yield* perform(() => userEvent.click(secondRow));
    yield* perform(() => expect(secondRow).toBeChecked());
    yield* perform(() =>
      expect(canvas.getByText(`1 of ${ROW_COUNT} rows selected`)).toBeVisible(),
    );
    yield* perform(() =>
      waitFor(() => expect(body.getByText("1 selected")).toBeVisible()),
    );

    yield* perform(() =>
      userEvent.type(canvas.getByRole("textbox", { name: "Name" }), "Bot_1999"),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          canvas.getAllByRole("checkbox", { name: "Select row" }),
        ).toHaveLength(1),
      ),
    );
    yield* perform(() => expect(canvas.getByText("Bot_1999")).toBeVisible());

    // A filter that hides every row offers to clear it instead of paging.
    yield* perform(() =>
      userEvent.type(canvas.getByRole("textbox", { name: "Name" }), "x"),
    );
    const noMatchingRows = yield* perform(() =>
      canvas.findByText("No matching rows"),
    );
    yield* perform(() => expect(noMatchingRows).toBeVisible());
    yield* perform(() =>
      expect(canvas.queryByText(/rows? selected/u)).toBeNull(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Clear filters" })),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(canvas.getByRole("textbox", { name: "Name" })).toHaveValue(""),
      ),
    );
    const selectRowCheckboxes = yield* perform(() =>
      canvas.findAllByRole("checkbox", { name: "Select row" }),
    );
    yield* perform(() => expect(selectRowCheckboxes).toHaveLength(50));
  }),
};

export const Empty: Story = {
  args: { data: [] },
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    const noAccountsYet = yield* perform(() =>
      canvas.findByText("No accounts yet"),
    );
    yield* perform(() => expect(noAccountsYet).toBeVisible());
    yield* perform(() =>
      expect(canvas.getByText("Add accounts to get started.")).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.queryByText(/rows? selected/u)).toBeNull(),
    );
    yield* perform(() => expect(canvas.queryByText(/Page \d+ of/u)).toBeNull());
  }),
};
