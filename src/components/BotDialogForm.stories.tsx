import { create } from "@bufbuild/protobuf";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { BotDialogForm } from "./bot-dialog-form";
import { ServerDialogSchema } from "@/generated/soulfire/bot_pb";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const dialog = create(ServerDialogSchema, {
  id: "storybook:server-settings",
  screenId: "storybook-screen",
  title: "Configure your session",
  canCloseWithEscape: true,
  body: [
    {
      element: {
        case: "plainMessage",
        value: { contents: "Choose the settings for this bot before joining." },
      },
    },
  ],
  inputs: [
    {
      input: {
        case: "text",
        value: {
          key: "name",
          label: "Display name",
          labelVisible: true,
          initial: "Explorer",
          maxLength: 32,
        },
      },
    },
    {
      input: {
        case: "text",
        value: {
          key: "notes",
          label: "Notes",
          labelVisible: true,
          initial: "Follow the marked path.",
          maxLength: 256,
          multiline: true,
          multilineMaxLines: 3,
        },
      },
    },
    {
      input: {
        case: "boolean",
        value: {
          key: "rules",
          label: "Accept the server rules",
          initial: false,
        },
      },
    },
    {
      input: {
        case: "singleOption",
        value: {
          key: "mode",
          label: "Game mode",
          labelVisible: true,
          initialOptionId: "survival",
          options: [
            { id: "survival", display: "Survival" },
            { id: "creative", display: "Creative" },
          ],
        },
      },
    },
    {
      input: {
        case: "numberRange",
        value: {
          key: "distance",
          label: "Follow distance",
          start: 1,
          end: 16,
          initial: 3,
        },
      },
    },
  ],
  actions: [{ label: "Join server" }],
});

const meta = {
  title: "Bots/Server dialog",
  component: BotDialogForm,
  args: {
    dialog,
    pending: false,
    onSubmit:
      fn<Parameters<typeof BotDialogForm>[0]["onSubmit"]>().mockResolvedValue(
        undefined,
      ),
  },
  decorators: [
    (Story) => (
      <div className="max-w-lg">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof BotDialogForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllInputs: Story = {};

export const SubmitEditedInputs: Story = {
  play: storyPlay(function* ({ args, canvas, canvasElement, userEvent }) {
    const name = canvas.getByRole("textbox", { name: "Display name" });
    yield* perform(() => userEvent.clear(name));
    yield* perform(() => userEvent.type(name, "Trailblazer"));
    yield* perform(() => userEvent.click(canvas.getByRole("checkbox")));
    yield* perform(() => userEvent.click(canvas.getByRole("combobox")));
    // Select options render in a portal outside the story's canvas.
    const creativeOption = yield* perform(() =>
      within(canvasElement.ownerDocument.body).findByRole("option", {
        name: "Creative",
      }),
    );
    yield* perform(() => userEvent.click(creativeOption));
    const distance = canvas.getByRole("spinbutton");
    yield* perform(() => userEvent.clear(distance));
    yield* perform(() => userEvent.type(distance, "4.5"));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Join server" })),
    );
    yield* perform(() =>
      expect(args.onSubmit).toHaveBeenCalledWith(0, {
        name: "Trailblazer",
        notes: "Follow the marked path.",
        rules: "true",
        mode: "creative",
        distance: "4.5",
      }),
    );
  }),
};

export const OpenOptionList: Story = {
  play: storyPlay(function* ({ canvas, canvasElement, userEvent }) {
    yield* perform(() => userEvent.click(canvas.getByRole("combobox")));
    // Select options render in a portal outside the story's canvas. The list
    // stays open, so the accessibility check covers it.
    const list = yield* perform(() =>
      within(canvasElement.ownerDocument.body).findByRole("listbox"),
    );
    yield* perform(() => expect(list).toHaveAccessibleName("Game mode"));
  }),
};

export const Pending: Story = {
  args: { pending: true },
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const submit = canvas.getByRole("button", { name: "Join server" });
    yield* perform(() => expect(submit).toBeDisabled());
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Dismiss" })).toBeDisabled(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("textbox", { name: "Display name" })),
    );
    yield* perform(() => userEvent.keyboard("{Enter}"));
    yield* perform(() => expect(args.onSubmit).not.toHaveBeenCalled());
  }),
};

export const EnterDoesNotSubmit: Story = {
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const name = canvas.getByRole("textbox", { name: "Display name" });
    yield* perform(() => userEvent.clear(name));
    yield* perform(() => userEvent.type(name, "Trailblazer{Enter}"));
    yield* perform(() =>
      userEvent.type(canvas.getByRole("spinbutton"), "{Enter}"),
    );
    yield* perform(() => expect(args.onSubmit).not.toHaveBeenCalled());
    yield* perform(() => expect(name).toHaveValue("Trailblazer"));
    // A line break in the notes still works.
    const notes = canvas.getByRole("textbox", { name: "Notes" });
    yield* perform(() => userEvent.type(notes, "{Enter}Stay close."));
    yield* perform(() =>
      expect(notes).toHaveValue("Follow the marked path.\nStay close."),
    );
    yield* perform(() => expect(args.onSubmit).not.toHaveBeenCalled());
  }),
};

export const DismissInvalidNumber: Story = {
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    yield* perform(() => userEvent.clear(canvas.getByRole("spinbutton")));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Dismiss" })),
    );
    yield* perform(() =>
      expect(args.onSubmit).toHaveBeenCalledWith(-1, {
        name: "Explorer",
        notes: "Follow the marked path.",
        rules: "false",
        mode: "survival",
      }),
    );
  }),
};

export const FailedSubmission: Story = {
  args: {
    onSubmit: fn<
      Parameters<typeof BotDialogForm>[0]["onSubmit"]
    >().mockRejectedValue(new Error("The server is unavailable")),
  },
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const name = canvas.getByRole("textbox", { name: "Display name" });
    yield* perform(() => userEvent.clear(name));
    yield* perform(() => userEvent.type(name, "Keep this draft"));
    const submit = canvas.getByRole("button", { name: "Join server" });
    yield* perform(() => userEvent.click(submit));
    yield* perform(() => expect(name).toHaveValue("Keep this draft"));
    yield* perform(() => userEvent.click(submit));
    yield* perform(() => expect(args.onSubmit).toHaveBeenCalledTimes(2));
    yield* perform(() =>
      expect(args.onSubmit).toHaveBeenLastCalledWith(
        0,
        expect.objectContaining({ name: "Keep this draft" }),
      ),
    );
  }),
};
