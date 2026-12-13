import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";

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
    globalThis.fetch = async (input) => {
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
      throw new Error(`Unexpected request: ${url}`);
    };
    return () => {
      globalThis.fetch = original;
    };
  },
} satisfies Meta<typeof AccountProvidersDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ComparesCapabilities: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await settledDialog(canvasElement);
    await userEvent.click(dialog.getByRole("radio", { name: /KynoSelling/u }));
    await expect(
      dialog.getByRole("button", { name: "Open KynoSelling checkout" }),
    ).toHaveAttribute("href", "https://kynoselling.xyz/?ref=SOULFIRE");
    await expect(dialog.getByText("SOULFIRE10")).toBeVisible();
    await userEvent.click(dialog.getByRole("radio", { name: /Localts/u }));
    await expect(
      dialog.getByRole("button", { name: "Create a Localts account" }),
    ).toHaveAttribute("href", "https://localts.store/?campaign=soulfire");
    await expect(dialog.getByText(/do not send a code/u)).toBeVisible();
  },
};

export const RavealtsShowsLiveStock: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await settledDialog(canvasElement);
    // Ravealts sells only on its website, so the gallery links there.
    await expect(
      dialog.getByRole("button", { name: "Open Ravealts checkout" }),
    ).toHaveAttribute("href", "https://ravealts.com?via=soulfire");
    await expect(
      dialog.queryByRole("button", { name: "Buy with Ravealts" }),
    ).not.toBeInTheDocument();
    await expect(
      await dialog.findByText("Not BanChecked Cookies"),
    ).toBeVisible();
    await expect(dialog.getByText("7 credits")).toBeVisible();
    await expect(dialog.getByText("76 in stock")).toBeVisible();
    await expect(dialog.getByText("Restocking soon")).toBeVisible();
  },
};
