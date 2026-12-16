import { Option, Effect } from "effect";
import { parseJson } from "@/lib/json.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, type userEvent, waitFor } from "storybook/test";

import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

type UserEvent = ReturnType<typeof userEvent.setup>;

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

function requestBody(body: BodyInit | null | undefined): string {
  return typeof body === "string" ? body : "";
}

const id = "550e8400-e29b-41d4-a716-446655440000";
const purchases: unknown[] = [];
const delivery = {
  purchase_id: id,
  products: [{ data: btoa("cookie-data"), access_token: "test-access-token" }],
  balance_after: 900,
  total_cost: 100,
};
const meta = {
  title: "Providers/Fernan accounts",
  component: AccountProvidersDialog,
  args: {
    open: true,
    initialProviderId: "fernan",
    canPurchase: true,
    onOpenChange: fn<() => void>(),
    onImport: fn<() => void>(),
  },
  beforeEach: ({ parameters }) => {
    const original = globalThis.fetch;
    // Stories share browser storage, so start each one without a saved key.
    localStorage.removeItem("fernan-api-key");
    purchases.length = 0;
    globalThis.fetch = (input, options) =>
      runStoryEffect(
        Effect.gen(function* () {
          const url = requestUrl(input);
          if (!url.startsWith("https://api.fernan.club/"))
            return yield* StoryError.make({
              message: `Unexpected request: ${url}`,
            });
          const path = new URL(url).pathname;
          let data: unknown;
          if (path.endsWith("/me"))
            data = { balance: parameters["lowBalance"] ? 50 : 1000 };
          else if (path.endsWith("/stock"))
            data = {
              stock: [
                {
                  product_id: 1,
                  product_name: "Cookie accounts",
                  category: "cookie",
                  count: 20,
                  price: 100,
                  purchase_limit: 5,
                },
              ],
            };
          else if (path.endsWith("/cooldown"))
            data = {
              cooldowns: [
                {
                  product_id: 1,
                  remaining_allowed: parameters["cooling"] ? 0 : 5,
                  on_cooldown: parameters["cooling"] === true,
                },
              ],
            };
          else if (path.endsWith("/purchases"))
            data = {
              purchases: [{ purchase_id: id, product_name: "Cookie accounts" }],
            };
          else if (path.endsWith("/purchase")) {
            const purchase = Option.getOrNull(
              parseJson(requestBody(options?.body)),
            );
            purchases.push(purchase);
            if (parameters["purchaseFails"])
              return new Response("", { status: 502 });
            data = delivery;
          } else data = { purchase: delivery };
          return Response.json({ success: true, data });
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

export const PurchaseWithReferral: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() => dialog.findByText("1,000"));
    yield* perform(() =>
      expect(localStorage.getItem("fernan-api-key")).toBe("test-key"),
    );
    const review = dialog.getByRole("button", { name: "Review order" });
    yield* perform(() => expect(review).toBeDisabled());
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Cookie accounts/u })),
    );
    yield* perform(() =>
      expect(dialog.getByLabelText("Referral code")).toHaveValue("SOULFIRE"),
    );
    yield* perform(() => userEvent.click(review));
    yield* perform(() => expect(purchases).toHaveLength(0));
    yield* perform(() =>
      expect(dialog.getByText("Listed total")).toBeVisible(),
    );

    // Going back keeps the order, and nothing is charged until confirmation.
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Back" })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("radio", { name: /Cookie accounts/u }),
      ).toBeChecked(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Review order" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Buy 1 account" })),
    );

    const purchaseComplete = yield* perform(() =>
      dialog.findByText("Purchase complete"),
    );
    yield* perform(() => expect(purchaseComplete).toBeVisible());
    yield* perform(() =>
      expect(purchases).toEqual([
        { product_id: 1, amount: 1, referral_code: "SOULFIRE" },
      ]),
    );
    yield* perform(() =>
      expect(dialog.getByText(/1 account delivered/u)).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Import 1 account" })),
    );
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        ["test-access-token"],
        AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
        "fernan",
      ),
    );
    yield* perform(() => expect(args.onOpenChange).toHaveBeenCalledWith(false));
  }),
};

export const RemovedReferralIsNotSent: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Cookie accounts/u })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Remove code" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Review order" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Buy 1 account" })),
    );
    yield* perform(() => dialog.findByText("Purchase complete"));
    yield* perform(() =>
      expect(purchases).toEqual([{ product_id: 1, amount: 1 }]),
    );
  }),
};

export const RecoverEarlierOrder: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("button", { name: "Use an earlier order" }),
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: new RegExp(id, "u") })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load order" })),
    );
    const orderLoaded = yield* perform(() => dialog.findByText("Order loaded"));
    yield* perform(() => expect(orderLoaded).toBeVisible());
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: "Microsoft cookies" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Import 1 account" })),
    );
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        ["cookie-data"],
        AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
        "fernan",
      ),
    );
    yield* perform(() => expect(purchases).toHaveLength(0));
  }),
};

export const Cooldown: Story = {
  parameters: { cooling: true },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() => expect(dialog.getByText("On cooldown")).toBeVisible());
    yield* perform(() =>
      expect(
        dialog.getByRole("radio", { name: /Cookie accounts/u }),
      ).toHaveAttribute("aria-disabled", "true"),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Review order" }),
      ).toBeDisabled(),
    );
    yield* perform(() => expect(purchases).toHaveLength(0));
  }),
};

export const LowBalanceOffersTopUp: Story = {
  parameters: { lowBalance: true },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Cookie accounts/u })),
    );
    yield* perform(() =>
      expect(dialog.getByText("Add funds to continue")).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Add funds at Fernan's Club" }),
      ).toHaveAttribute("href", "https://fernan.club"),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Review order" }),
      ).toBeDisabled(),
    );
  }),
};

export const UncertainPurchaseLocksRetry: Story = {
  parameters: { purchaseFails: true },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Cookie accounts/u })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Review order" })),
    );
    const buy = dialog.getByRole("button", { name: "Buy 1 account" });
    yield* perform(() => userEvent.click(buy));
    const orderCheckWarning = yield* perform(() =>
      dialog.findByText("Check your orders before buying again"),
    );
    yield* perform(() => expect(orderCheckWarning).toBeVisible());
    yield* perform(() => expect(buy).toBeDisabled());
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("button", { name: "Check recent orders" }),
      ),
    );
    yield* perform(() =>
      dialog.findByRole("heading", { name: "Choose your accounts" }),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("radio", { name: new RegExp(id, "u") }),
      ).toBeVisible(),
    );
    yield* perform(() => expect(purchases).toHaveLength(1));
  }),
};
