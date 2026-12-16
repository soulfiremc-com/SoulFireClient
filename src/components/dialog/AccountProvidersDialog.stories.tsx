import { Effect } from "effect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

const meta = {
  title: "Providers/Account providers",
  component: AccountProvidersDialog,
  args: {
    open: true,
    canPurchase: true,
    onOpenChange: fn<() => void>(),
    onImport: fn<() => void>(),
  },
  beforeEach: () => {
    const original = globalThis.fetch;
    globalThis.fetch = (input) =>
      runStoryEffect(
        Effect.gen(function* () {
          const url = requestUrl(input);
          if (url === "https://ravealts.com/api/store/products")
            return Response.json({
              success: true,
              data: [
                {
                  id: "cookies",
                  name: "Not BanChecked Cookies",
                  price: 7,
                  category: "Cookies",
                  restockSoon: false,
                  stockCount: 76,
                },
                {
                  id: "mfa",
                  name: "Full access",
                  price: 600,
                  category: "MFA",
                  restockSoon: true,
                  stockCount: 0,
                },
              ],
            });
          return yield* StoryError.make({
            message: `Unexpected request: ${url}`,
          });
        }),
      );
    return () => {
      globalThis.fetch = original;
    };
  },
} satisfies Meta<typeof AccountProvidersDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ComparesCapabilities: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* settledDialog(canvasElement);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /KynoSelling/u })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Open KynoSelling checkout" }),
      ).toHaveAttribute("href", "https://kynoselling.xyz/?ref=SOULFIRE"),
    );
    yield* perform(() => expect(dialog.getByText("SOULFIRE10")).toBeVisible());
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Localts/u })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Create a Localts account" }),
      ).toHaveAttribute("href", "https://localts.store/?campaign=soulfire"),
    );
    yield* perform(() =>
      expect(dialog.getByText(/do not send a code/u)).toBeVisible(),
    );
  }),
};

export const RavealtsShowsLiveStock: Story = {
  play: storyPlay(function* ({ canvasElement }) {
    const dialog = yield* settledDialog(canvasElement);
    // Ravealts sells only on its website, so the gallery links there.
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Open Ravealts checkout" }),
      ).toHaveAttribute("href", "https://ravealts.com?via=soulfire"),
    );
    yield* perform(() =>
      expect(
        dialog.queryByRole("button", { name: "Buy with Ravealts" }),
      ).not.toBeInTheDocument(),
    );
    const notBancheckedCookies = yield* perform(() =>
      dialog.findByText("Not BanChecked Cookies"),
    );
    yield* perform(() => expect(notBancheckedCookies).toBeVisible());
    yield* perform(() => expect(dialog.getByText("7 credits")).toBeVisible());
    yield* perform(() => expect(dialog.getByText("76 in stock")).toBeVisible());
    yield* perform(() =>
      expect(dialog.getByText("Restocking soon")).toBeVisible(),
    );
  }),
};
