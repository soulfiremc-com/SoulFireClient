import { stringifyJson } from "@/lib/json.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, type userEvent, waitFor } from "storybook/test";

import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";

type UserEvent = ReturnType<typeof userEvent.setup>;

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

function apiKey(options: RequestInit | undefined): string | null {
  return new Headers(options?.headers).get("X-API-Key");
}

const purchases: string[] = [];
const catalogRequests: (string | null)[] = [];
const meta = {
  title: "Providers/Localts accounts",
  component: AccountProvidersDialog,
  args: {
    open: true,
    initialProviderId: "localts",
    canPurchase: true,
    onOpenChange: fn<() => void>(),
    onImport: fn<() => void>(),
  },
  beforeEach: ({ parameters }) => {
    const original = globalThis.fetch;
    // Stories share browser storage, so start each one without a saved key.
    localStorage.removeItem("localts-api-key");
    purchases.length = 0;
    catalogRequests.length = 0;
    globalThis.fetch = async (input, options) => {
      const url = requestUrl(input);
      if (!url.startsWith("https://localts.store/v1/"))
        throw new Error(`Unexpected request: ${url}`);
      if (url.endsWith("/products")) {
        catalogRequests.push(apiKey(options));
        // Localts puts its catalog behind the API key.
        if (apiKey(options) !== "test-key")
          return new Response("<html>Forbidden</html>", { status: 403 });
        if (parameters["catalogFails"])
          return new Response("", { status: 500 });
        return Response.json({
          success: true,
          products: [
            {
              id: "cookies",
              name: "Cookie accounts",
              category: "Minecraft (Non-Full Access)",
              priceInCredits: 10,
              stock: 20,
              type: "Text",
              quantityDiscounts: { 10: 20 },
            },
            {
              id: "mfa",
              name: "Full access accounts",
              category: "Minecraft (Full Access)",
              priceInCredits: 50,
              stock: 3,
              type: "Text",
            },
            {
              id: "vpn",
              name: "VPN subscription",
              category: "VPN",
              priceInCredits: 5,
              stock: 9,
              type: "Text",
            },
          ],
        });
      }
      if (url.endsWith("/me"))
        return Response.json({ success: true, username: "test", balance: 100 });
      if (url.includes("/orders?page="))
        return Response.json({
          success: true,
          orders: [
            {
              id: "order-123",
              productId: "cookies",
              productType: "Text",
              timestamp: 1,
            },
          ],
        });
      if (url.includes("/purchase?")) {
        purchases.push(url);
        return Response.json({ success: true, orderId: "order-123" });
      }
      return Response.json({
        success: true,
        "order-id": "order-123",
        status:
          parameters["deliveryState"] === "pending" ? "PACKAGING" : "PACKAGED",
        "order-status":
          parameters["deliveryState"] === "refunded" ? "REFUNDED" : "COMPLETE",
        items: parameters["deliveryState"]
          ? []
          : [{ id: "item-1", content: "test-cookie-value" }],
      });
    };
    return () => {
      globalThis.fetch = original;
    };
  },
} satisfies Meta<typeof AccountProvidersDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

async function connect(
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = await settledDialog(canvasElement);
  await userEvent.type(dialog.getByLabelText("API key"), "test-key");
  await waitFor(() =>
    expect(dialog.getByRole("button", { name: "Connect" })).toBeEnabled(),
  );
  await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
  await dialog.findByRole("heading", { name: "Choose your accounts" });
  return dialog;
}

export const PurchaseAndImport: Story = {
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await connect(canvasElement, userEvent);
    await expect(dialog.getByText("100 credits")).toBeVisible();
    // The catalog loads only with the key, and lists only account products.
    await expect(catalogRequests).toEqual(["test-key"]);
    await expect(localStorage.getItem("localts-api-key")).toBe("test-key");
    await expect(
      dialog.getByRole("radio", { name: /Full access accounts.*Full access/u }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("radio", { name: /Cookie accounts.*Non-full access/u }),
    ).toBeVisible();
    await expect(
      dialog.queryByText("VPN subscription"),
    ).not.toBeInTheDocument();
    await expect(dialog.getByText("20% off from 10")).toBeVisible();
    await userEvent.click(
      dialog.getByRole("radio", { name: /Cookie accounts/u }),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Review order" }));
    await expect(purchases).toHaveLength(0);
    await userEvent.click(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    );
    await expect(await dialog.findByText("Purchase complete")).toBeVisible();
    await expect(purchases).toHaveLength(1);
    await expect(
      await dialog.findByText("Order status: COMPLETE. 1 delivered item."),
    ).toBeVisible();
    const importButton = dialog.getByRole("button", {
      name: "Import 1 account",
    });
    await expect(importButton).toBeDisabled();
    await userEvent.click(
      dialog.getByRole("radio", { name: "Localts MSAAUTH cookie tokens" }),
    );
    await userEvent.click(importButton);
    await expect(args.onImport).toHaveBeenCalledWith(
      [
        stringifyJson([
          {
            domain: "login.live.com",
            name: "__Host-MSAAUTHP",
            value: "test-cookie-value",
          },
        ]),
      ],
      AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
      "localts",
    );
  },
};

async function recover(
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = await connect(canvasElement, userEvent);
  await userEvent.click(
    dialog.getByRole("button", { name: "Use an earlier order" }),
  );
  await userEvent.click(dialog.getByRole("radio", { name: /order-123/u }));
  await userEvent.click(dialog.getByRole("button", { name: "Load order" }));
  return dialog;
}

export const PendingOrder: Story = {
  parameters: { deliveryState: "pending" },
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await recover(canvasElement, userEvent);
    await expect(
      await dialog.findByText("Your order is still being packaged"),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Check delivery" }),
    ).toBeEnabled();
    await expect(args.onImport).not.toHaveBeenCalled();
    await expect(purchases).toHaveLength(0);
  },
};

export const RefundedOrder: Story = {
  parameters: { deliveryState: "refunded" },
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await recover(canvasElement, userEvent);
    await expect(
      await dialog.findByText("This order was refunded"),
    ).toBeVisible();
    await expect(
      dialog.queryByRole("button", { name: /^Import/u }),
    ).not.toBeInTheDocument();
    await expect(args.onImport).not.toHaveBeenCalled();
  },
};

export const CatalogLoadFailure: Story = {
  parameters: { catalogFails: true },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await settledDialog(canvasElement);
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      "unsupported response",
    );
    await expect(dialog.getByLabelText("API key")).toBeEnabled();
  },
};

export const DemoModeCannotPurchase: Story = {
  args: { canPurchase: false },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await connect(canvasElement, userEvent);
    await userEvent.click(
      dialog.getByRole("radio", { name: /Cookie accounts/u }),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Review order" }));
    await expect(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    ).toBeDisabled();
    await expect(
      dialog.getByText(
        "Connect to a SoulFire server to purchase or import resources.",
      ),
    ).toBeVisible();
    await expect(purchases).toHaveLength(0);
  },
};
