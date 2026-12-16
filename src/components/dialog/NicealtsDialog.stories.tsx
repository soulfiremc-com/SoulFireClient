import { stringifyJson } from "@/lib/json.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { strToU8, zipSync } from "fflate";
import { expect, fn, type userEvent, waitFor } from "storybook/test";

import { AccountTypeCredentials } from "@/generated/soulfire/common_pb";
import AccountProvidersDialog from "./account-providers-dialog.tsx";
import { settledDialog } from "./provider-story-helpers.ts";
import { runStoryEffect, StoryError } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { Effect } from "effect";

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
    globalThis.fetch = (input, options) =>
      runStoryEffect(
        Effect.gen(function* () {
          const url = new URL(requestUrl(input));
          if (url.origin !== "https://app.nicealts.com")
            return yield* StoryError.make({
              message: `Unexpected request: ${url.href}`,
            });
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
  yield* perform(() => dialog.findByText("10 credits, 9 in stock"));
  yield* perform(() =>
    userEvent.type(dialog.getByLabelText("API key"), "nice-key"),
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
    dialog.findByRole("heading", { name: "Choose your account" }),
  );
  return dialog;
});

const review = Effect.fn("review")(function* (
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = yield* connect(canvasElement, userEvent);
  yield* perform(() => expect(dialog.getByText("500 credits")).toBeVisible());
  yield* perform(() =>
    userEvent.click(
      dialog.getByRole("radio", { name: /Unbanned, level 1-7/u }),
    ),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: "Review order" })),
  );
  yield* perform(() => expect(purchases).toHaveLength(0));
  return dialog;
});

export const PurchaseAndImport: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay 10 credits" })),
    );
    const purchaseComplete = yield* perform(() =>
      dialog.findByText("Purchase complete"),
    );
    yield* perform(() => expect(purchaseComplete).toBeVisible());
    yield* perform(() =>
      expect(purchases).toEqual([
        stringifyJson({ api_key: "nice-key", product_id: "1" }),
      ]),
    );
    yield* perform(() =>
      expect(localStorage.getItem("nicealts-api-key")).toBe("nice-key"),
    );
    // Nicealts links carry no referral, so no affiliate note is shown.
    yield* perform(() =>
      expect(
        dialog.queryByText(/may support SoulFire/u),
      ).not.toBeInTheDocument(),
    );
    // Token deliveries preselect the access token format.
    yield* perform(() =>
      expect(
        dialog.getByRole("radio", { name: "Microsoft access token" }),
      ).toBeChecked(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Import 1 account" })),
    );
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        [token],
        AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
        "nicealts",
      ),
    );
  }),
};

const buyCookies = Effect.fn("buyCookies")(function* (
  canvasElement: HTMLElement,
  userEvent: { type: UserEvent["type"]; click: UserEvent["click"] },
) {
  const dialog = yield* connect(canvasElement, userEvent);
  yield* perform(() =>
    userEvent.click(dialog.getByRole("radio", { name: /DonutSMP cookies/u })),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: "Review order" })),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: "Pay 5 credits" })),
  );
  const purchaseComplete = yield* perform(() =>
    dialog.findByText("Purchase complete"),
  );
  yield* perform(() => expect(purchaseComplete).toBeVisible());
  yield* perform(() =>
    expect(purchases).toEqual([
      stringifyJson({ api_key: "nice-key", product_id: "4" }),
    ]),
  );
  return dialog;
});

export const CookiePurchaseAndImport: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* buyCookies(canvasElement, userEvent);
    const importButton = yield* perform(() =>
      dialog.findByRole("button", { name: "Import 2 accounts" }),
    );
    yield* perform(() => userEvent.click(importButton));
    yield* perform(() =>
      expect(downloads).toEqual(["?api_key=nice-key&order_id=%23Ck1"]),
    );
    // Cookie files have only one login format, so no choice is shown.
    yield* perform(() =>
      expect(
        dialog.queryByRole("radio", { name: "Microsoft access token" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        cookieJars.map((jar) => jar.split("\n").at(-1)),
        AccountTypeCredentials.MICROSOFT_JAVA_COOKIES,
        "nicealts",
      ),
    );
  }),
};

export const CookieDownloadCanBeRetried: Story = {
  parameters: { downloadFailures: 1 },
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* buyCookies(canvasElement, userEvent);
    const alert = yield* perform(() => dialog.findByRole("alert"));
    yield* perform(() =>
      expect(alert).toHaveTextContent("unsupported response"),
    );
    // The order went through, so the retry downloads it without buying again.
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Download cookies" })),
    );
    const importButton = yield* perform(() =>
      dialog.findByRole("button", { name: "Import 2 accounts" }),
    );
    yield* perform(() => userEvent.click(importButton));
    yield* perform(() => expect(downloads).toHaveLength(2));
    yield* perform(() => expect(purchases).toHaveLength(1));
    yield* perform(() => expect(args.onImport).toHaveBeenCalledOnce());
  }),
};

export const RecoverRecentPurchase: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* connect(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("button", { name: "Use an earlier order" }),
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /#aB3dE/u })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load order" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Import 1 account" })),
    );
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        [token],
        AccountTypeCredentials.MICROSOFT_JAVA_ACCESS_TOKEN,
        "nicealts",
      ),
    );
    yield* perform(() => expect(purchases).toHaveLength(0));
  }),
};

export const UncertainPurchaseIsNotRetried: Story = {
  parameters: { purchaseFailure: "server" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay 10 credits" })),
    );
    const orderCheckWarning = yield* perform(() =>
      dialog.findByText("Check your orders before buying again"),
    );
    yield* perform(() => expect(orderCheckWarning).toBeVisible());
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Pay 10 credits" }),
      ).toBeDisabled(),
    );
    yield* perform(() => expect(purchases).toHaveLength(1));
    // A fresh order history settles the question, so buying works again.
    yield* perform(() =>
      userEvent.click(
        dialog.getByRole("button", { name: "Check recent orders" }),
      ),
    );
    yield* perform(() => dialog.findByRole("button", { name: "Load order" }));
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Buy new" })),
    );
    yield* perform(() =>
      expect(
        dialog.queryByText("Check your orders before buying again"),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Review order" })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Pay 10 credits" }),
      ).toBeEnabled(),
    );
    yield* perform(() => expect(purchases).toHaveLength(1));
  }),
};

export const FailedCheckIsNotUncertain: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    checks.fail = true;
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay 10 credits" })),
    );
    yield* perform(() => dialog.findByRole("alert"));
    // The balance check failed before the purchase request, so nothing was
    // bought and no order check is needed.
    yield* perform(() =>
      expect(
        dialog.queryByText("Check your orders before buying again"),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(purchases).toHaveLength(0));
  }),
};

export const RateLimitedPurchase: Story = {
  parameters: { purchaseFailure: "rate" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Pay 10 credits" })),
    );
    const alert = yield* perform(() => dialog.findByRole("alert"));
    yield* perform(() => expect(alert).toHaveTextContent("Wait 40 seconds"));
    // A rate limit means nothing was bought, so no order check is needed.
    yield* perform(() =>
      expect(
        dialog.queryByText("Check your orders before buying again"),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() => expect(purchases).toHaveLength(1));
  }),
};

export const DemoModeCannotPurchase: Story = {
  args: { canPurchase: false },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* review(canvasElement, userEvent);
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Pay 10 credits" }),
      ).toBeDisabled(),
    );
    yield* perform(() => expect(purchases).toHaveLength(0));
  }),
};
