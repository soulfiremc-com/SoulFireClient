import { DateTime, Option, Effect } from "effect";
import { parseJson } from "@/lib/json.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, type userEvent, waitFor } from "storybook/test";

import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

type UserEvent = ReturnType<typeof userEvent.setup>;

interface OrderPost {
  idempotencyKey: string | undefined;
  body: string;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function clientReference(body: string): string {
  const parsed = Option.getOrUndefined(parseJson(body));
  return typeof parsed === "object" &&
    parsed !== null &&
    "client_reference" in parsed &&
    typeof parsed.client_reference === "string"
    ? parsed.client_reference
    : "";
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

function error(code: string, status: number, headers?: HeadersInit) {
  return Response.json(
    {
      error: { code, message: code, request_id: "req_test", retryable: false },
    },
    { status, ...(headers && { headers }) },
  );
}

const order = {
  order_id: "order123",
  client_reference: "soulfire-test",
  product_id: "regular-unbanned",
  requested_quantity: 1,
  delivered_quantity: 1,
  refunded_quantity: 0,
  currency: "USD",
  scale: 2,
  charged_minor: 650,
  refunded_minor: 0,
  created_at: "2026-12-02T22:24:35.000Z",
  warranty_expires_at: "2026-12-09T22:24:49.000Z",
  order_url: "https://altsmc.com/order?id=order123",
};

const quotes: string[] = [];
const orderPosts: OrderPost[] = [];
const meta = {
  title: "Providers/AltsMC accounts",
  component: AccountProvidersDialog,
  args: {
    open: true,
    initialProviderId: "alts-fast",
    canPurchase: true,
    onOpenChange: fn<() => void>(),
    onImport: fn<() => void>(),
    onMicrosoftSignIn: fn<() => void>(),
  },
  beforeEach: ({ parameters }) => {
    const original = globalThis.fetch;
    // Stories share browser storage, so start each one without a saved key.
    localStorage.removeItem("altsmc-api-key");
    quotes.length = 0;
    orderPosts.length = 0;
    let orderReads = 0;
    let placed: string | null = null;
    const failure = text(parameters["orderFailure"]);
    const recoverStatus = text(parameters["recoverStatus"]);
    const attribution = text(parameters["attribution"]) ?? "accepted";
    // Server clock offset in milliseconds, to test quotes against it.
    const serverAhead =
      typeof parameters["serverAhead"] === "number"
        ? parameters["serverAhead"]
        : 0;
    let deliveryReads = 0;
    const deliveryPreparing = parameters["deliveryPreparing"] === true;
    globalThis.fetch = (input, options) =>
      runStoryEffect(
        Effect.gen(function* () {
          const url = new URL(requestUrl(input));
          if (url.origin !== "https://altsmc.com")
            return yield* StoryError.make({
              message: `Unexpected request: ${url.href}`,
            });
          const headers = new Headers(options?.headers);
          if (headers.get("X-API-Key") !== "amc_live_test")
            return error("INVALID_API_KEY", 401);
          if (url.pathname === "/v1/me")
            return Response.json({
              data: {
                customer_id: "c1",
                display_name: "player",
                balance: { amount_minor: 10_000, currency: "USD", scale: 2 },
              },
            });
          if (url.pathname === "/v1/products")
            return Response.json({
              data: {
                products: [
                  {
                    product_id: "regular-unbanned",
                    name: "Regular Unbanned Account",
                    available_quantity: 40,
                    purchasable: true,
                    min_quantity: 1,
                    max_quantity: 100,
                    cooldown_until: null,
                    price: {
                      unit_amount_minor: 650,
                      currency: "USD",
                      scale: 2,
                      bulk_tiers: [
                        {
                          min_quantity: 10,
                          discount_percent: 10,
                          unit_amount_minor: 600,
                        },
                      ],
                    },
                  },
                ],
              },
            });
          if (url.pathname === "/v1/quotes") {
            const now = yield* DateTime.now;
            quotes.push(text(options?.body) ?? "");
            return Response.json(
              {
                data: {
                  quote_id: "qt_test",
                  expires_at: now.pipe(
                    DateTime.add({ seconds: 60 }),
                    DateTime.formatIso,
                  ),
                  product_id: "regular-unbanned",
                  quantity: 1,
                  currency: "USD",
                  scale: 2,
                  unit_amount_minor: 650,
                  subtotal_minor: 650,
                  discounts: [],
                  total_minor: 650,
                  balance_after_minor: 9350,
                  attribution: {
                    partner_id: "pistonmaster",
                    referral_code: "SOULFIRE",
                    status: attribution,
                    reason: attribution === "accepted" ? null : "self_referral",
                  },
                },
              },
              {
                status: 201,
                headers: {
                  Date: now
                    .pipe(
                      DateTime.add({ milliseconds: serverAhead }),
                      DateTime.toDateUtc,
                    )
                    .toUTCString(),
                },
              },
            );
          }
          if (url.pathname === "/v1/orders" && options?.method === "POST") {
            const body = text(options.body) ?? "";
            orderPosts.push({
              idempotencyKey: headers.get("Idempotency-Key") ?? undefined,
              body,
            });
            if (failure === "server" && orderPosts.length === 1)
              return error("INTERNAL_ERROR", 500);
            if (failure === "price") return error("PRICE_CHANGED", 409);
            if (failure === "rate")
              return error("RATE_LIMITED", 429, { "Retry-After": "7" });
            const reference = clientReference(body);
            placed = reference;
            return Response.json(
              {
                data: {
                  order_id: "order123",
                  status: "processing",
                  client_reference: reference,
                  retry_after_seconds: 1,
                },
              },
              { status: 202 },
            );
          }
          if (url.pathname === "/v1/orders") {
            const reference = url.searchParams.get("client_reference");
            const found = reference === null || reference === placed;
            return Response.json({
              data: {
                orders: found
                  ? [
                      {
                        ...order,
                        client_reference: placed ?? order.client_reference,
                        status: recoverStatus ?? "completed",
                      },
                    ]
                  : [],
                next_cursor: null,
              },
            });
          }
          if (url.pathname === "/v1/orders/order123") {
            orderReads++;
            return Response.json({
              data: {
                ...order,
                status:
                  recoverStatus ??
                  (orderReads === 1 ? "processing" : "completed"),
                retry_after_seconds: 1,
              },
            });
          }
          if (url.pathname === "/v1/orders/order123/delivery") {
            deliveryReads++;
            if (deliveryPreparing && deliveryReads === 1)
              return Response.json({
                data: {
                  order_id: "order123",
                  schema_version: 1,
                  status: "preparing",
                  items: [],
                  next_cursor: null,
                },
              });
            return Response.json({
              data: {
                order_id: "order123",
                schema_version: 1,
                status: "ready",
                items: [
                  {
                    item_id: "item1",
                    username: "TestPlayer",
                    format: "full_access_bundle",
                    login: { email: "player@outlook.com", password: null },
                    recovery: {
                      code: "AAAAA-BBBBB-CCCCC",
                      email: "player@msaccountsafety.com",
                    },
                    two_factor: {
                      required: true,
                      method: "security_email",
                      totp_url: "https://mctotps.com/",
                    },
                    import: {
                      formats: [],
                      requires_user_action: true,
                      next_step: "secure_then_sign_in",
                    },
                    securing_url: "https://altsmc.com/secure",
                  },
                ],
                next_cursor: null,
              },
            });
          }
          return error("NOT_FOUND", 404);
        }),
      );
    return () => {
      globalThis.fetch = original;
    };
  },
} satisfies Meta<typeof AccountProvidersDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

const review = Effect.fn("review")(function* (
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = yield* settledDialog(canvasElement);
  yield* perform(() =>
    userEvent.type(dialog.getByLabelText("API key"), "amc_live_test"),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: "Connect" })),
  );
  yield* perform(() =>
    dialog.findByRole("heading", { name: "Choose your accounts" }),
  );
  yield* perform(() => expect(dialog.getByText("$100.00")).toBeVisible());
  yield* perform(() =>
    userEvent.click(
      dialog.getByRole("radio", { name: /Regular Unbanned Account/u }),
    ),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: "Get exact price" })),
  );
  yield* perform(() =>
    dialog.findByRole("heading", { name: "Review your order" }),
  );
  yield* perform(() =>
    expect(parseJson(quotes[0] ?? "{}").pipe(Option.getOrNull)).toEqual({
      product_id: "regular-unbanned",
      quantity: 1,
      referral_code: "SOULFIRE",
      coupon_code: null,
    }),
  );
  yield* perform(() => expect(orderPosts).toHaveLength(0));
  return dialog;
});

export const PurchaseAndSecure: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() => expect(dialog.getByText("SOULFIRE")).toBeVisible());
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay $6.50" })),
    );
    // The first read finds the order still processing.
    yield* perform(() =>
      dialog.findByText("Order placed. AltsMC is delivering it"),
    );
    yield* perform(() =>
      expect(dialog.queryByText("Purchase complete")).not.toBeInTheDocument(),
    );
    const signInGuide = yield* perform(() =>
      dialog.findByText("Before you sign in", undefined, {
        timeout: 5000,
      }),
    );
    yield* perform(() => expect(signInGuide).toBeVisible());
    yield* perform(() =>
      expect(dialog.getByText("Purchase complete")).toBeVisible(),
    );
    yield* perform(() => expect(orderPosts).toHaveLength(1));
    yield* perform(() => expect(orderPosts[0]?.idempotencyKey).toBeTruthy());
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: /AAAAA-BBBBB-CCCCC/u }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("button", { name: "Sign in with Microsoft" }),
      ),
    );
    yield* perform(() => expect(args.onMicrosoftSignIn).toHaveBeenCalledOnce());
    yield* perform(() => expect(args.onOpenChange).toHaveBeenCalledWith(false));
    yield* perform(() => expect(args.onImport).not.toHaveBeenCalled());
  }),
};

export const UncertainOrderRetriesSameRequest: Story = {
  parameters: { orderFailure: "server" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay $6.50" })),
    );
    const orderCheckWarning = yield* perform(() =>
      dialog.findByText("Check your orders before buying again"),
    );
    yield* perform(() => expect(orderCheckWarning).toBeVisible());
    // The retry reuses the attempt, and stays locked until the order check.
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Retry payment of $6.50" }),
      ).toBeDisabled(),
    );
    yield* perform(() =>
      expect(dialog.getByRole("button", { name: "Back" })).toBeDisabled(),
    );
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("button", { name: "Check recent orders" }),
      ),
    );
    yield* perform(() =>
      dialog.findByText(/AltsMC has no order for this payment/u),
    );
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("button", { name: "Retry payment of $6.50" }),
      ),
    );
    yield* perform(() =>
      dialog.findByText("Before you sign in", undefined, {
        timeout: 5000,
      }),
    );
    yield* perform(() => expect(orderPosts).toHaveLength(2));
    yield* perform(() => expect(orderPosts[1]).toEqual(orderPosts[0]));
  }),
};

export const PriceChangedNeedsNewQuote: Story = {
  parameters: { orderFailure: "price" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay $6.50" })),
    );
    const alert = yield* perform(() => dialog.findByRole("alert"));
    yield* perform(() =>
      expect(alert).toHaveTextContent(
        "The price changed. Get a new price and confirm again. Request ID: req_test",
      ),
    );
    yield* perform(() =>
      expect(
        dialog.queryByRole("button", { name: /Pay|Retry payment/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Get a new price" })),
    );
    yield* perform(() => dialog.findByRole("button", { name: "Pay $6.50" }));
    yield* perform(() => expect(quotes).toHaveLength(2));
    yield* perform(() => expect(orderPosts).toHaveLength(1));
  }),
};

export const RateLimitedOrder: Story = {
  parameters: { orderFailure: "rate" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay $6.50" })),
    );
    const alert = yield* perform(() => dialog.findByRole("alert"));
    yield* perform(() => expect(alert).toHaveTextContent("Wait 7 seconds"));
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Retry payment of $6.50" }),
      ).toBeEnabled(),
    );
    yield* perform(() => expect(orderPosts).toHaveLength(1));
  }),
};

export const ReferralShownOnlyWhenAccepted: Story = {
  parameters: { attribution: "ineligible" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      expect(dialog.queryByText("SOULFIRE")).not.toBeInTheDocument(),
    );
  }),
};

export const QuoteExpiryFollowsServerClock: Story = {
  // The server clock is past the expiry, so the quote has already expired
  // even though the local clock says it holds for a minute.
  parameters: { serverAhead: 61_000 },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      expect(
        dialog.getByText(/This price has probably expired/u),
      ).toBeVisible(),
    );
    // AltsMC decides when the payment arrives, so paying stays possible.
    yield* perform(() =>
      expect(dialog.getByRole("button", { name: "Pay $6.50" })).toBeEnabled(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Get a new price" })),
    );
    yield* perform(() => waitFor(() => expect(quotes).toHaveLength(2)));
    yield* perform(() => expect(orderPosts).toHaveLength(0));
  }),
};

export const DeliveryNotReadyIsPolled: Story = {
  parameters: { recoverStatus: "completed", deliveryPreparing: true },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* settledDialog(canvasElement);
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "amc_live_test"),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Connect" })),
    );
    const earlierOrderButton = yield* perform(() =>
      dialog.findByRole("button", { name: "Use an earlier order" }),
    );
    yield* perform(() => userEvent.click(earlierOrderButton));
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /order123/u })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load order" })),
    );
    yield* perform(() => dialog.findByText("AltsMC is delivering your order"));
    yield* perform(() =>
      expect(
        dialog.queryByText("This order has no delivered accounts."),
      ).not.toBeInTheDocument(),
    );
    const signInGuide = yield* perform(() =>
      dialog.findByText("Before you sign in", undefined, {
        timeout: 5000,
      }),
    );
    yield* perform(() => expect(signInGuide).toBeVisible());
  }),
};

export const RefundedOrder: Story = {
  parameters: { recoverStatus: "refunded" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* settledDialog(canvasElement);
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "amc_live_test"),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Connect" })),
    );
    const earlierOrderButton = yield* perform(() =>
      dialog.findByRole("button", { name: "Use an earlier order" }),
    );
    yield* perform(() => userEvent.click(earlierOrderButton));
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /order123/u })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load order" })),
    );
    const orderWasRefunded = yield* perform(() =>
      dialog.findByText("This order was refunded"),
    );
    yield* perform(() => expect(orderWasRefunded).toBeVisible());
    yield* perform(() =>
      expect(
        dialog.queryByRole("button", { name: "Sign in with Microsoft" }),
      ).not.toBeInTheDocument(),
    );
  }),
};

export const DemoModeCannotPurchase: Story = {
  args: { canPurchase: false },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      expect(dialog.getByRole("button", { name: "Pay $6.50" })).toBeDisabled(),
    );
    yield* perform(() => expect(orderPosts).toHaveLength(0));
  }),
};
