import type { Meta, StoryObj } from "@storybook/react-vite";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { Effect } from "effect";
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
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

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
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      expect(canvas.getByTestId("editor")).toHaveAttribute("dir", "rtl"),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Initial name" })),
    );
    const input = canvas.getByRole("textbox", { name: "Display name" });
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "Updated name{Enter}"));
    yield* perform(() =>
      expect(args.onSubmit).toHaveBeenCalledWith("Updated name"),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Updated name" })),
    );
    yield* perform(() => userEvent.clear(canvas.getByRole("textbox")));
    yield* perform(() =>
      userEvent.type(canvas.getByRole("textbox"), "Discarded{Escape}"),
    );
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Updated name" })).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.queryByRole("textbox")).not.toBeInTheDocument(),
    );
  }),
};

export const TypingBeforeNextFrame: Story = {
  ...EditAndCancel,
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const frames: FrameRequestCallback[] = [];
    yield* Effect.acquireUseRelease(
      Effect.sync(() => ({
        requestFrame: spyOn(globalThis, "requestAnimationFrame").mockImplementation(
          (callback) => frames.push(callback),
        ),
        cancelFrame: spyOn(globalThis, "cancelAnimationFrame").mockImplementation(
          () => {},
        ),
      })),
      () =>
        Effect.gen(function* () {
          const canvas = within(canvasElement);
          yield* perform(() =>
            userEvent.click(canvas.getByRole("button", { name: "Initial name" })),
          );
          const input = canvas.getByRole("textbox", { name: "Display name" });
          yield* perform(() => userEvent.clear(input));
          yield* perform(() => userEvent.keyboard("U"));
          // Deliver a pending selection frame after the first real keystroke.
          for (const callback of frames.splice(0)) callback(performance.now());
          yield* perform(() => userEvent.keyboard("pdated name{Enter}"));
          yield* perform(() =>
            expect(args.onSubmit).toHaveBeenCalledWith("Updated name"),
          );
          yield* perform(() =>
            expect(
              canvas.getByRole("button", { name: "Updated name" }),
            ).toBeVisible(),
          );
        }),
      ({ requestFrame, cancelFrame }) =>
        Effect.sync(() => {
          requestFrame.mockRestore();
          cancelFrame.mockRestore();
        }),
    );
  }),
};

export const QrImage: Story = {
  render: () => (
    <QRCode value="https://soulfiremc.com" render={<figure />}>
      <QRCodeImage alt="Connection code" />
    </QRCode>
  ),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    const image = yield* perform(() =>
      canvas.findByRole("img", { name: "Connection code" }),
    );
    yield* perform(() =>
      expect(image).toHaveAttribute(
        "src",
        expect.stringContaining("data:image/png"),
      ),
    );
  }),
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
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() =>
      expect(canvas.getByRole("region", { name: "Logs" })).toHaveTextContent(
        "Server ready",
      ),
    );
    yield* perform(() =>
      expect(canvas.getByRole("region", { name: "History" })).toHaveTextContent(
        "Previous run",
      ),
    );
  }),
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
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const canvas = within(canvasElement);
    // Options render in a portal outside the story's canvas.
    const page = within(canvasElement.ownerDocument.body);
    yield* perform(() =>
      userEvent.click(canvas.getByRole("combobox", { name: "Sort by" })),
    );
    const sortList = yield* perform(() => page.findByRole("listbox"));
    yield* perform(() => expect(sortList).toHaveAccessibleName("Sort by"));
    yield* perform(() => userEvent.keyboard("{Escape}"));
    // The second list stays open, so the accessibility check covers it.
    yield* perform(() =>
      userEvent.click(canvas.getByRole("combobox", { name: "Group by" })),
    );
    const groupList = yield* perform(() =>
      page.findByRole("listbox", { name: "Group by" }),
    );
    yield* perform(() => expect(groupList).toBeVisible());
  }),
};
