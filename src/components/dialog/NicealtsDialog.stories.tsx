import { stringifyJson } from "@/lib/json.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { strToU8, zipSync } from "fflate";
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

function cookieJar(user: string) {
  return [
    "# Netscape HTTP Cookie File",
    "",
    `.login.live.com\tTRUE\t/\tTRUE\t0\t__Host-MSAAUTHP\t${user}`,
  ].join("\n");
}

const cookieJars = [cookieJar("first"), cookieJar("second")];

function cookieArchive(): Blob {
  const archive = zipSync({
    "first.txt": strToU8(cookieJars[0] ?? ""),
    "second.txt": strToU8(cookieJars[1] ?? ""),
  });
  return new Blob([new Uint8Array(archive)]);
}

const purchases: string[] = [];
const downloads: string[] = [];
// Stories turn this on to make the balance check fail before a purchase.
const checks = { fail: false };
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
    downloads.length = 0;
    checks.fail = false;
    const purchaseFailure = text(parameters["purchaseFailure"]);
    let downloadFailures = parameters["downloadFailures"] === 1 ? 1 : 0;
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
      if (url.pathname === "/api/download-file") {
        downloads.push(url.search);
        if (url.searchParams.get("api_key") !== "nice-key")
          return new Response("", { status: 401 });
        if (downloadFailures > 0) {
          downloadFailures -= 1;
          return new Response("", { status: 502 });
        }
        return new Response(cookieArchive());
      }
      const body = text(options?.body) ?? "";
      if (!body.includes('"api_key":"nice-key"'))
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      if (url.pathname === "/api/balance" && checks.fail)
        return new Response("", { status: 502 });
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
      return body.includes('"product_id":"4"')
        ? Response.json({ items: [], order_id: "#Ck1" })
        : Response.json({ items: [token], order_id: "#Ce9j" });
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
      stringifyJson({ api_key: "nice-key", product_id: "1" }),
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

async function buyCookies(
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = await connect(canvasElement, userEvent);
  await userEvent.click(
    dialog.getByRole("radio", { name: /DonutSMP cookies/u }),
  );
  await userEvent.click(dialog.getByRole("button", { name: "Review order" }));
  await userEvent.click(dialog.getByRole("button", { name: "Pay 5 credits" }));
  await expect(await dialog.findByText("Purchase complete")).toBeVisible();
  await expect(purchases).toEqual([
    stringifyJson({ api_key: "nice-key", product_id: "4" }),
  ]);
  return dialog;
}

export const CookiePurchaseAndImport: Story = {
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await buyCookies(canvasElement, userEvent);
    await userEvent.click(
      await dialog.findByRole("button", { name: "Import 2 accounts" }),
    );
    await expect(downloads).toEqual(["?api_key=nice-key&order_id=%23Ck1"]);
    // Cookie files have only one login format, so no choice is shown.
    await expect(
      dialog.queryByRole("radio", { name: "Microsoft access token" }),
    ).not.toBeInTheDocument();
    await expect(args.onImport).toHaveBeenCalledWith(
      cookieJars.map((jar) => jar.split("\n").at(-1)),
      AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
      "nicealts",
    );
  },
};

export const CookieDownloadCanBeRetried: Story = {
  parameters: { downloadFailures: 1 },
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await buyCookies(canvasElement, userEvent);
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      "unsupported response",
    );
    // The order went through, so the retry downloads it without buying again.
    await userEvent.click(
      dialog.getByRole("button", { name: "Download cookies" }),
    );
    await userEvent.click(
      await dialog.findByRole("button", { name: "Import 2 accounts" }),
    );
    await expect(downloads).toHaveLength(2);
    await expect(purchases).toHaveLength(1);
    await expect(args.onImport).toHaveBeenCalledOnce();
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
    // A fresh order history settles the question, so buying works again.
    await userEvent.click(
      dialog.getByRole("button", { name: "Check recent orders" }),
    );
    await dialog.findByRole("button", { name: "Load order" });
    await userEvent.click(dialog.getByRole("button", { name: "Buy new" }));
    await expect(
      dialog.queryByText("Check your orders before buying again"),
    ).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Review order" }));
    await expect(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    ).toBeEnabled();
    await expect(purchases).toHaveLength(1);
  },
};

export const FailedCheckIsNotUncertain: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await review(canvasElement, userEvent);
    checks.fail = true;
    await userEvent.click(
      dialog.getByRole("button", { name: "Pay 10 credits" }),
    );
    await dialog.findByRole("alert");
    // The balance check failed before the purchase request, so nothing was
    // bought and no order check is needed.
    await expect(
      dialog.queryByText("Check your orders before buying again"),
    ).not.toBeInTheDocument();
    await expect(purchases).toHaveLength(0);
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
