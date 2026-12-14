import type { Meta, StoryObj } from "@storybook/react-vite";
import { Deferred } from "effect";
import { TrashIcon } from "lucide-react";
import { useState } from "react";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { ConfirmDialog } from "./confirm-dialog.tsx";

function ConfirmDialogHarness(props: { onConfirm: () => unknown }) {
  const [open, setOpen] = useState(true);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      icon={<TrashIcon />}
      title="Remove 2 users?"
      description="This permanently removes the selected users."
      confirmLabel="Remove"
      onConfirm={props.onConfirm}
    />
  );
}

const meta = {
  title: "Dialogs/Confirm dialog",
  component: ConfirmDialogHarness,
  args: { onConfirm: fn() },
} satisfies Meta<typeof ConfirmDialogHarness>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ClosesAfterSyncConfirm: Story = {
  play: storyPlay(function* ({ args }) {
    const remove = yield* perform(() =>
      screen.findByRole("button", { name: "Remove" }),
    );
    yield* perform(() => userEvent.click(remove));
    yield* perform(() => expect(args.onConfirm).toHaveBeenCalledOnce());
    yield* perform(() =>
      waitFor(() =>
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
      ),
    );
  }),
};

let pendingConfirm = Deferred.makeUnsafe<undefined>();

export const StaysOpenWhileConfirmIsPending: Story = {
  args: {
    onConfirm: fn(() => {
      pendingConfirm = Deferred.makeUnsafe<undefined>();
      return pendingConfirm.pipe(Deferred.await, runStoryEffect);
    }),
  },
  play: storyPlay(function* ({ args }) {
    const confirm = yield* perform(() =>
      screen.findByRole("button", { name: "Remove" }),
    );
    yield* perform(() => userEvent.click(confirm));

    yield* perform(() => expect(args.onConfirm).toHaveBeenCalledOnce());
    yield* perform(() =>
      expect(screen.getByRole("alertdialog")).toBeInTheDocument(),
    );
    yield* perform(() => expect(confirm).toBeDisabled());
    yield* perform(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled(),
    );

    yield* Deferred.succeed(pendingConfirm, undefined);
    yield* perform(() =>
      waitFor(() =>
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
      ),
    );
  }),
};
