import type { Meta, StoryObj } from "@storybook/react-vite";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { expect, fn, spyOn, within } from "storybook/test";
import {
  Editable,
  EditableInput,
  EditableLabel,
  EditablePreview,
} from "./editable";
import { QRCode, QRCodeImage } from "./qr-code";
import { Scroller } from "./scroller";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";

const meta = {
  title: "UI/Base composition",
  component: Editable,
  args: { defaultValue: "Initial name", onSubmit: fn<() => void>() },
} satisfies Meta<typeof Editable>;
export default meta;
type Story = StoryObj<typeof meta>;

export const EditAndCancel: Story = {
  render: (args) => (
    <DirectionProvider direction="rtl">
      <Editable {...args} render={<section data-testid="editor" />}>
        <EditableLabel>Display name</EditableLabel>
        <EditablePreview render={<span />} />
        <EditableInput />
      </Editable>
    </DirectionProvider>
  ),
  play: async ({ args, canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("editor")).toHaveAttribute("dir", "rtl");
    await userEvent.click(canvas.getByRole("button", { name: "Initial name" }));
    const input = canvas.getByRole("textbox", { name: "Display name" });
    await userEvent.clear(input);
    await userEvent.type(input, "Updated name{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledWith("Updated name");
    await userEvent.click(canvas.getByRole("button", { name: "Updated name" }));
    await userEvent.clear(canvas.getByRole("textbox"));
    await userEvent.type(canvas.getByRole("textbox"), "Discarded{Escape}");
    await expect(
      canvas.getByRole("button", { name: "Updated name" }),
    ).toBeVisible();
    await expect(canvas.queryByRole("textbox")).not.toBeInTheDocument();
  },
};

export const TypingBeforeNextFrame: Story = {
  ...EditAndCancel,
  play: async ({ args, canvasElement, userEvent }) => {
    const frames: FrameRequestCallback[] = [];
    const requestFrame = spyOn(globalThis, "requestAnimationFrame").mockImplementation(
      (callback) => frames.push(callback),
    );
    const cancelFrame = spyOn(globalThis, "cancelAnimationFrame").mockImplementation(
      () => {},
    );
    try {
      const canvas = within(canvasElement);
      await userEvent.click(canvas.getByRole("button", { name: "Initial name" }));
      const input = canvas.getByRole("textbox", { name: "Display name" });
      await userEvent.clear(input);
      await userEvent.keyboard("U");
      // Deliver a pending selection frame after the first real keystroke.
      for (const callback of frames.splice(0)) callback(performance.now());
      await userEvent.keyboard("pdated name{Enter}");
      await expect(args.onSubmit).toHaveBeenCalledWith("Updated name");
      await expect(canvas.getByRole("button", { name: "Updated name" })).toBeVisible();
    } finally {
      requestFrame.mockRestore();
      cancelFrame.mockRestore();
    }
  },
};

export const QrImage: Story = {
  render: () => (
    <QRCode value="https://soulfiremc.com" render={<figure />}>
      <QRCodeImage alt="Connection code" />
    </QRCode>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("img", { name: "Connection code" }),
    ).toHaveAttribute("src", expect.stringContaining("data:image/png"));
  },
};

export const ScrollContainers: Story = {
  render: () => (
    <>
      <Scroller render={<section aria-label="Logs" />}>Server ready</Scroller>
      <Scroller withNavigation render={<section aria-label="History" />}>
        Previous run
      </Scroller>
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("region", { name: "Logs" }),
    ).toHaveTextContent("Server ready");
    await expect(
      canvas.getByRole("region", { name: "History" }),
    ).toHaveTextContent("Previous run");
  },
};

const sortItems = [
  { value: "name", label: "Name" },
  { value: "date", label: "Date" },
];

export const SelectListName: Story = {
  render: () => (
    <>
      <span id="sort-label">Sort by</span>
      <Select items={sortItems} defaultValue="name">
        <SelectTrigger aria-labelledby="sort-label">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sortItems.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select items={sortItems} defaultValue="date">
        <SelectTrigger aria-label="Group by">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sortItems.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    // Options render in a portal outside the story's canvas.
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Sort by" }));
    await expect(await page.findByRole("listbox")).toHaveAccessibleName(
      "Sort by",
    );
    await userEvent.keyboard("{Escape}");
    // The second list stays open, so the accessibility check covers it.
    await userEvent.click(canvas.getByRole("combobox", { name: "Group by" }));
    await expect(
      await page.findByRole("listbox", { name: "Group by" }),
    ).toBeVisible();
  },
};
