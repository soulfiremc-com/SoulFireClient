import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, type userEvent, waitFor } from "storybook/test";

import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";

type UserEvent = ReturnType<typeof userEvent.setup>;

const token = "eyJraWQiOiJhIn0.eyJzdWIiOiJiIn0.c2ln";

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

const purchases: string[] = [];
const meta = {
  title: "Providers/Nicealts accounts",
  component: AccountProvidersDialog,
  args: {
    open: true,
    initialProviderId: "nicealts",
    canPurchase: true,
    onOpenChange: fn<() => void>(),
    onImport: fn<() => void>(),
  },
  beforeEach: ({ parameters }) => {
    const original = globalThis.fetch;
    // Stories share browser storage, so start each one without a saved key.
    localStorage.removeItem("nicealts-api-key");
    purchases.length = 0;
    const purchaseFailure = text(parameters["purchaseFailure"]);
    globalThis.fetch = async (input, options) => {
      const url = new URL(requestUrl(input));
      if (url.origin !== "https://app.nicealts.com")
        throw new Error(`Unexpected request: ${url.href}`);
      if (url.pathname === "/public/stock")
        return Response.json({
          status: "success",
          stock: { "1": 9, "4": 3, "5": 0, "6": 2, "68": 1 },
          prices: { "1": 10, "4": 5, "5": 5, "6": 2, "68": 0 },
        });
      const body = text(options?.body) ?? "";
      if (!body.includes('"api_key":"nice-key"'))
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      if (url.pathname === "/api/balance")
        return Response.json({ balance: 500, username: "player" });
      if (url.pathname === "/api/history")
        return Response.json({
          status: "success",
          history: [
            {
              purchase_id: "#aB3dE",
              product_id: "6",
              timestamp: "2026-12-01 13:40:12",
              items: [token],
              mc_usernames: ["Steve"],
              refund_status: "",
            },
          ],
        });
      purchases.push(body);
      if (purchaseFailure === "server")
        return new Response("", { status: 502 });
      if (purchaseFailure === "rate")
        return Response.json(
          { error: "Rate limited" },
          { status: 429, headers: { "Retry-After": "40" } },
        );
      return Response.json({ items: [token], order_id: "#Ce9j" });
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
  await dialog.findByText("10 credits, 9 in stock");
  await userEvent.type(dialog.getByLabelText("API key"), "nice-key");
  await waitFor(() =>
    expect(dialog.getByRole("button", { name: "Connect" })).toBeEnabled(),
  );
  await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
  await dialog.findByRole("heading", { name: "Choose your account" });
  return dialog;
}

async function review(
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = await connect(canvasElement, userEvent);
  await expect(dialog.getByText("500 credits")).toBeVisible();
  // Cookie products deliver a zip file, so they are sold on Nicealts only.
  await expect(
    dialog.getByRole("radio", { name: /DonutSMP cookies/u }),
  ).toHaveAttribute("aria-disabled", "true");
  await userEvent.click(
    dialog.getByRole("radio", { name: /Unbanned, level 1-7/u }),
  );
  await userEvent.click(dialog.getByRole("button", { name: "Review order" }));
  await expect(purchases).toHaveLength(0);
  return dialog;
}

export const PurchaseAndImport: Story = {
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await review(canvasElement, userEvent);
    await userEvent.click(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    );
    await expect(await dialog.findByText("Purchase complete")).toBeVisible();
    await expect(purchases).toEqual([
      JSON.stringify({ api_key: "nice-key", product_id: "1" }),
    ]);
    await expect(localStorage.getItem("nicealts-api-key")).toBe("nice-key");
    // Nicealts links carry no referral, so no affiliate note is shown.
    await expect(
      dialog.queryByText(/may support SoulFire/u),
    ).not.toBeInTheDocument();
    // Token deliveries preselect the access token format.
    await expect(
      dialog.getByRole("radio", { name: "Microsoft access token" }),
    ).toBeChecked();
    await userEvent.click(
      dialog.getByRole("button", { name: "Import 1 account" }),
    );
    await expect(args.onImport).toHaveBeenCalledWith(
      [token],
      AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
      "nicealts",
    );
  },
};

export const RecoverRecentPurchase: Story = {
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await connect(canvasElement, userEvent);
    await userEvent.click(
      dialog.getByRole("button", { name: "Use an earlier order" }),
    );
    await userEvent.click(dialog.getByRole("radio", { name: /#aB3dE/u }));
    await userEvent.click(dialog.getByRole("button", { name: "Load order" }));
    await userEvent.click(
      dialog.getByRole("button", { name: "Import 1 account" }),
    );
    await expect(args.onImport).toHaveBeenCalledWith(
      [token],
      AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
      "nicealts",
    );
    await expect(purchases).toHaveLength(0);
  },
};

export const UncertainPurchaseIsNotRetried: Story = {
  parameters: { purchaseFailure: "server" },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await review(canvasElement, userEvent);
    await userEvent.click(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    );
    await expect(
      await dialog.findByText("Check your orders before buying again"),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    ).toBeDisabled();
    await expect(purchases).toHaveLength(1);
  },
};

export const RateLimitedPurchase: Story = {
  parameters: { purchaseFailure: "rate" },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await review(canvasElement, userEvent);
    await userEvent.click(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    );
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Wait 40 seconds",
    );
    // A rate limit means nothing was bought, so no order check is needed.
    await expect(
      dialog.queryByText("Check your orders before buying again"),
    ).not.toBeInTheDocument();
    await expect(purchases).toHaveLength(1);
  },
};

export const DemoModeCannotPurchase: Story = {
  args: { canPurchase: false },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await review(canvasElement, userEvent);
    await expect(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    ).toBeDisabled();
    await expect(purchases).toHaveLength(0);
  },
};
