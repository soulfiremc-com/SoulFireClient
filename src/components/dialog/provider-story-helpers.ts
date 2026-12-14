import { expect, waitFor, within } from "storybook/test";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform } from "@/stories-support/effect-play.ts";
import { Effect } from "effect";

/** Waits for the dialog entry animation before a story interacts with it. */
export const settledDialog = Effect.fn("settledDialog")(function* (
  canvasElement: HTMLElement,
) {
  const page = within(canvasElement.ownerDocument.body);
  const element = yield* perform(() =>
    waitFor(() =>
      runStoryEffect(
        Effect.gen(function* () {
          const current = page.getByRole("dialog");
          yield* perform(() => expect(current).toBeVisible());
          return current;
        }),
      ),
    ),
  );
  return within(element);
});
