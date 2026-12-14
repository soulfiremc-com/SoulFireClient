import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import { page } from "vitest/browser";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { assertDefined } from "@/lib/assert-defined";
import { Effect } from "effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect } from "@/stories-support/run-story-effect";

function OverlayExample({ kind }: { kind: "popover" | "dropdown" }) {
  return kind === "popover" ? (
    <Popover>
      <PopoverTrigger render={<Button />}>Open details</PopoverTrigger>
      <PopoverContent className="w-96">
        <PopoverTitle>Details</PopoverTitle>
        {Array.from({ length: 30 }, (_, id) => (
          <p key={`detail-${id}`}>Detail {id + 1}</p>
        ))}
      </PopoverContent>
    </Popover>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button />}>
        Choose language
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-96">
        <DropdownMenuGroup>
          <DropdownMenuItem>English</DropdownMenuItem>
          <DropdownMenuItem>Deutsch</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const meta = {
  title: "Layout/Overlay boundaries",
  component: OverlayExample,
  args: { kind: "popover" },
  beforeEach: () =>
    runStoryEffect(
      Effect.gen(function* () {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- Storybook outside Vitest has no browser page
        if (!page) return undefined;
        const original = { width: innerWidth, height: innerHeight };
        yield* perform(() => page.viewport(320, 480));
        return () => page.viewport(original.width, original.height);
      }),
    ),
} satisfies Meta<typeof OverlayExample>;
export default meta;
type Story = StoryObj<typeof meta>;

export const PopoverFitsSmallScreen: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        within(canvasElement).getByRole("button", { name: "Open details" }),
      ),
    );
    const title = yield* perform(() =>
      within(document.body).findByText("Details", {
        exact: true,
      }),
    );
    const popup = assertDefined(
      title.closest<HTMLElement>('[data-slot="popover-content"]'),
      "Expected title.closest<HTMLElement>([data-slot=popover-content]) to exist",
    );
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            const rect = popup.getBoundingClientRect();
            yield* perform(() => expect(rect.left).toBeGreaterThanOrEqual(0));
            yield* perform(() =>
              expect(rect.right).toBeLessThanOrEqual(innerWidth),
            );
            yield* perform(() => expect(rect.top).toBeGreaterThanOrEqual(0));
            yield* perform(() =>
              expect(rect.bottom).toBeLessThanOrEqual(innerHeight),
            );
          }),
        ),
      ),
    );
    popup.scrollTop = popup.scrollHeight;
    yield* perform(() =>
      waitFor(() => expect(popup.scrollTop).toBeGreaterThan(0)),
    );
    const last = within(popup).getByText("Detail 30").getBoundingClientRect();
    yield* perform(() =>
      expect(last.bottom).toBeLessThanOrEqual(
        popup.getBoundingClientRect().bottom,
      ),
    );
  }),
};

export const LanguageMenuFitsSmallScreen: Story = {
  args: { kind: "dropdown" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        within(canvasElement).getByRole("button", { name: "Choose language" }),
      ),
    );
    const menu = yield* perform(() => within(document.body).findByRole("menu"));
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            const rect = menu.getBoundingClientRect();
            yield* perform(() => expect(rect.left).toBeGreaterThanOrEqual(0));
            yield* perform(() =>
              expect(rect.right).toBeLessThanOrEqual(innerWidth),
            );
          }),
        ),
      ),
    );
  }),
};
