import { stringifyJson } from "@/lib/json.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, type userEvent, waitFor } from "storybook/test";

import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { Effect } from "effect";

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
    globalThis.fetch = (input, options) =>
      runStoryEffect(
        Effect.gen(function* () {
          const url = requestUrl(input);
          if (!url.startsWith("https://localts.store/v1/"))
            return yield* StoryError.make({
              message: `Unexpected request: ${url}`,
            });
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
            return Response.json({
              success: true,
              username: "test",
              balance: 100,
            });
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
              parameters["deliveryState"] === "pending"
                ? "PACKAGING"
                : "PACKAGED",
            "order-status":
              parameters["deliveryState"] === "refunded"
                ? "REFUNDED"
                : "COMPLETE",
            items: parameters["deliveryState"]
              ? []
              : [{ id: "item-1", content: "test-cookie-value" }],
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

const connect = Effect.fn("connect")(function* (
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = yield* settledDialog(canvasElement);
  yield* perform(() =>
    userEvent.type(dialog.getByLabelText("API key"), "test-key"),
  );
  yield* perform(() =>
    waitFor(() =>
      expect(dialog.getByRole("button", { name: "Connect" })).toBeEnabled(),
    ),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: "Connect" })),
  );
  yield* perform(() =>
    dialog.findByRole("heading", { name: "Choose your accounts" }),
  );
  return dialog;
});

export const PurchaseAndImport: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() => expect(dialog.getByText("100 credits")).toBeVisible());
    // The catalog loads only with the key, and lists only account products.
    yield* perform(() => expect(catalogRequests).toEqual(["test-key"]));
    yield* perform(() =>
      expect(localStorage.getItem("localts-api-key")).toBe("test-key"),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("radio", {
          name: /Full access accounts.*Full access/u,
        }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("radio", {
          name: /Cookie accounts.*Non-full access/u,
        }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(dialog.queryByText("VPN subscription")).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(dialog.getByText("20% off from 10")).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Cookie accounts/u })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Review order" })),
    );
    yield* perform(() => expect(purchases).toHaveLength(0));
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay 10 credits" })),
    );
    const purchaseComplete = yield* perform(() =>
      dialog.findByText("Purchase complete"),
    );
    yield* perform(() => expect(purchaseComplete).toBeVisible());
    yield* perform(() => expect(purchases).toHaveLength(1));
    const orderStatus = yield* perform(() =>
      dialog.findByText("Order status: COMPLETE. 1 delivered item."),
    );
    yield* perform(() => expect(orderStatus).toBeVisible());
    const importButton = dialog.getByRole("button", {
      name: "Import 1 account",
    });
    yield* perform(() => expect(importButton).toBeDisabled());
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("radio", { name: "Localts MSAAUTH cookie tokens" }),
      ),
    );
    yield* perform(() => userEvent.click(importButton));
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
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
      ),
    );
  }),
};

const recover = Effect.fn("recover")(function* (
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = yield* connect(canvasElement, userEvent);
  yield* perform(() =>
    userEvent.click(
      dialog.getByRole("button", { name: "Use an earlier order" }),
    ),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("radio", { name: /order-123/u })),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: "Load order" })),
  );
  return dialog;
});

export const PendingOrder: Story = {
  parameters: { deliveryState: "pending" },
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* recover(canvasElement, userEvent);
    const packagingNotice = yield* perform(() =>
      dialog.findByText("Your order is still being packaged"),
    );
    yield* perform(() => expect(packagingNotice).toBeVisible());
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Check delivery" }),
      ).toBeEnabled(),
    );
    yield* perform(() => expect(args.onImport).not.toHaveBeenCalled());
    yield* perform(() => expect(purchases).toHaveLength(0));
  }),
};

export const RefundedOrder: Story = {
  parameters: { deliveryState: "refunded" },
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* recover(canvasElement, userEvent);
    const orderWasRefunded = yield* perform(() =>
      dialog.findByText("This order was refunded"),
    );
    yield* perform(() => expect(orderWasRefunded).toBeVisible());
    yield* perform(() =>
      expect(
        dialog.queryByRole("button", { name: /^Import/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(args.onImport).not.toHaveBeenCalled());
  }),
};

export const CatalogLoadFailure: Story = {
  parameters: { catalogFails: true },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* settledDialog(canvasElement);
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Connect" })),
    );
    const alert = yield* perform(() => dialog.findByRole("alert"));
    yield* perform(() =>
      expect(alert).toHaveTextContent("unsupported response"),
    );
    yield* perform(() =>
      expect(dialog.getByLabelText("API key")).toBeEnabled(),
    );
  }),
};

export const DemoModeCannotPurchase: Story = {
  args: { canPurchase: false },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Cookie accounts/u })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Review order" })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Pay 10 credits" }),
      ).toBeDisabled(),
    );
    yield* perform(() =>
      expect(
        dialog.getByText(
          "Connect to a SoulFire server to purchase or import resources.",
        ),
      ).toBeVisible(),
    );
    yield* perform(() => expect(purchases).toHaveLength(0));
  }),
};
