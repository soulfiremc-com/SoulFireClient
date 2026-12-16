import { Option, Effect } from "effect";
import { parseJson } from "@/lib/json.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  expect,
  fn,
  mocked,
  screen,
  type userEvent,
  waitFor,
} from "storybook/test";

import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import ProxyProvidersDialog from "./proxy-providers-dialog.tsx";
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

const requests: {
  url: string;
  body?: string;
  authorization?: string | undefined;
}[] = [];
const meta = {
  title: "Providers/Proxy connections",
  component: ProxyProvidersDialog,
  args: {
    open: true,
    canImport: true,
    onOpenChange: fn<() => void>(),
    onImport: fn(() => Promise.resolve()),
  },
  beforeEach: ({ parameters }) => {
    const original = globalThis.fetch;
    requests.length = 0;
    // Stories share browser storage, so each one sets its own saved key.
    localStorage.removeItem("webshare-api-key");
    if (typeof parameters["savedWebshareKey"] === "string")
      localStorage.setItem("webshare-api-key", parameters["savedWebshareKey"]);
    globalThis.fetch = (input, options) =>
      runStoryEffect(
        Effect.gen(function* () {
          const url = requestUrl(input);
          if (url.startsWith("https://proxy.webshare.io/")) {
            requests.push({
              url,
              authorization:
                new Headers(options?.headers).get("Authorization") ?? undefined,
            });
            // A residential plan: no direct list, and backbone entries have no address.
            if (parameters["residentialWebshare"]) {
              if (url.includes("mode=direct"))
                return Response.json(
                  { detail: "Invalid mode" },
                  { status: 400 },
                );
              return Response.json({
                next: null,
                results: [
                  {
                    proxy_address: null,
                    port: 9999,
                    username: "test-user-1",
                    password: "test-password",
                    valid: true,
                  },
                ],
              });
            }
            return Response.json({
              next: null,
              results: [
                {
                  proxy_address: "192.0.2.1",
                  port: 1080,
                  username: "test-user",
                  password: "test-password",
                  valid: true,
                },
              ],
            });
          }
          if (url.startsWith("https://proxy-seller.com/")) {
            requests.push({ url, body: requestBody(options?.body) });
            if (url.endsWith("/order/calc"))
              return Response.json({
                status: "success",
                data: {
                  total: 1.8,
                  balance:
                    typeof parameters["sellerBalance"] === "number"
                      ? parameters["sellerBalance"]
                      : 40,
                  currency: "USD",
                },
              });
            if (url.endsWith("/order/make"))
              return Response.json({
                status: "success",
                data: { orderId: "order-456" },
              });
            return Response.json({
              status: "success",
              data: {
                items: [
                  {
                    ip: "192.0.2.2",
                    port_socks: 1080,
                    port_http: 8080,
                    login: "seller-user",
                    password: "seller-password",
                  },
                ],
              },
            });
          }
          return yield* StoryError.make({
            message: `Unexpected request: ${url}`,
          });
        }),
      );
    return () => {
      globalThis.fetch = original;
    };
  },
} satisfies Meta<typeof ProxyProvidersDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const openProvider = Effect.fn("openProvider")(function* (
  canvasElement: HTMLElement,
  userEvent: { click: UserEvent["click"] },
  name: string,
  action: string,
) {
  const dialog = yield* settledDialog(canvasElement);
  yield* perform(() =>
    userEvent.click(dialog.getByRole("radio", { name: new RegExp(name, "u") })),
  );
  yield* perform(() =>
    userEvent.click(dialog.getByRole("button", { name: action })),
  );
  return dialog;
});

export const ResidentialWebshareUsesBackbone: Story = {
  parameters: { residentialWebshare: true },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load proxies" })),
    );
    const alert = yield* perform(() => dialog.findByRole("alert"));
    yield* perform(() =>
      expect(alert).toHaveTextContent("Choose it under Product"),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("combobox", { name: "Product" })),
    );
    const residentialBackboneOption = yield* perform(() =>
      screen.findByRole("option", { name: "Residential backbone" }),
    );
    yield* perform(() => userEvent.click(residentialBackboneOption));
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load proxies" })),
    );
    const proxyHost = yield* perform(() =>
      dialog.findByText("p.webshare.io:1080"),
    );
    yield* perform(() => expect(proxyHost).toBeVisible());
  }),
};

export const ImportExisting: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const dialog = yield* openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    const next = dialog.getByRole("button", { name: "Continue" });
    yield* perform(() => expect(next).toBeDisabled());
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() => userEvent.click(next));
    yield* perform(() => expect(requests).toHaveLength(0));
    yield* perform(() =>
      expect(localStorage.getItem("webshare-api-key")).toBeNull(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load proxies" })),
    );
    const readySummary = yield* perform(() =>
      dialog.findByText(
        "1 proxy is ready to import. Existing entries will be skipped.",
      ),
    );
    yield* perform(() => expect(readySummary).toBeVisible());
    yield* perform(() =>
      expect(dialog.getByText("192.0.2.1:1080")).toBeVisible(),
    );
    yield* perform(() =>
      expect(dialog.queryByText("test-password")).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(requests[0]?.authorization).toBe("Token test-key"),
    );
    // The key is saved only after Webshare accepted it.
    yield* perform(() =>
      expect(localStorage.getItem("webshare-api-key")).toBe("test-key"),
    );
    yield* perform(() => expect(args.onImport).not.toHaveBeenCalled());
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Import 1 proxy" })),
    );
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        [
          {
            type: ProxyProto_Type.SOCKS5,
            address: "inet://192.0.2.1:1080",
            username: "test-user",
            password: "test-password",
          },
        ],
        "webshare",
      ),
    );
    // The dialog closes once the import settles.
    yield* perform(() =>
      waitFor(() => expect(args.onOpenChange).toHaveBeenCalledWith(false)),
    );
  }),
};

export const PurchaseWithAffiliate: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* openProvider(
      canvasElement,
      userEvent,
      "Proxy-Seller",
      "Buy with Proxy-Seller",
    );
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Buy with provider balance" }),
      ).toHaveAttribute("aria-pressed", "true"),
    );
    yield* perform(() =>
      expect(dialog.getByLabelText("Affiliate or discount code")).toHaveValue(
        "SOULFIREMC",
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Check price" })),
    );
    const purchase = yield* perform(() =>
      dialog.findByRole("button", {
        name: "Purchase for 1.8 USD",
      }),
    );
    yield* perform(() => expect(dialog.getByText("38.2 USD")).toBeVisible());
    yield* perform(() =>
      expect(requests.some((entry) => entry.url.endsWith("/order/make"))).toBe(
        false,
      ),
    );
    yield* perform(() => userEvent.click(purchase));
    const orderCreated = yield* perform(() =>
      dialog.findByText("Order order-456 created"),
    );
    yield* perform(() => expect(orderCreated).toBeVisible());
    const made = requests.filter((entry) => entry.url.endsWith("/order/make"));
    yield* perform(() => expect(made).toHaveLength(1));
    yield* perform(() =>
      expect(
        parseJson(made[0]?.body ?? "null").pipe(Option.getOrNull),
      ).toMatchObject({
        coupon: "SOULFIREMC",
        paymentId: "balance",
      }),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load proxies" })),
    );
    const importButton = yield* perform(() =>
      dialog.findByRole("button", { name: "Import 1 proxy" }),
    );
    yield* perform(() => expect(importButton).toBeEnabled());
    yield* perform(() =>
      expect(requests.at(-1)?.url).toContain("orderId=order-456"),
    );
  }),
};

export const InsufficientBalanceOffersTopUp: Story = {
  parameters: { sellerBalance: 1 },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* openProvider(
      canvasElement,
      userEvent,
      "Proxy-Seller",
      "Buy with Proxy-Seller",
    );
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Buy with provider balance" }),
      ).toHaveAttribute("aria-pressed", "true"),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Check price" })),
    );
    const purchaseButton = yield* perform(() =>
      dialog.findByRole("button", { name: "Purchase for 1.8 USD" }),
    );
    yield* perform(() => expect(purchaseButton).toBeDisabled());
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Add funds at Proxy-Seller" }),
      ).toHaveAttribute(
        "href",
        expect.stringContaining("partner=GRJY71PA3XWPPP"),
      ),
    );
  }),
};

export const CheckoutOnlyProvider: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* settledDialog(canvasElement);
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: /Checkout only/u })),
    );
    yield* perform(() =>
      expect(dialog.queryByRole("radio", { name: /Webshare/u })).toBeNull(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /FlameProxies/u })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Open FlameProxies checkout" }),
      ).toHaveAttribute("href", expect.stringContaining("referral=42M1SH76")),
    );
    yield* perform(() =>
      expect(
        dialog.queryByRole("button", { name: /Connect|Buy with/u }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(dialog.getByText(/Buy on the provider's site/u)).toBeVisible(),
      ),
    );
  }),
};

export const SavedWebshareKey: Story = {
  parameters: { savedWebshareKey: "saved-key" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    yield* perform(() =>
      expect(dialog.getByLabelText("API key")).toHaveValue("saved-key"),
    );
    yield* perform(() =>
      expect(
        dialog.getByText(/SoulFire saves this API key on this device/u),
      ).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Forget saved key" })),
    );
    yield* perform(() =>
      expect(dialog.getByLabelText("API key")).toHaveValue(""),
    );
    yield* perform(() =>
      expect(localStorage.getItem("webshare-api-key")).toBeNull(),
    );
    yield* perform(() =>
      expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled(),
    );
    yield* perform(() => expect(requests).toHaveLength(0));
  }),
};

export const ChangeProviderClearsCredentials: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "All providers" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("radio", { name: /Thordata/u })),
    );
    yield* perform(() => expect(dialog.getByText("THORDATA")).toBeVisible());
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Connect Thordata" })),
    );
    yield* perform(() =>
      expect(dialog.getByLabelText("API key")).toHaveValue(""),
    );
    yield* perform(() =>
      expect(dialog.getByLabelText("Account sign")).toBeVisible(),
    );
  }),
};

export const DemoMode: Story = {
  args: { canImport: false },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    const dialog = yield* settledDialog(canvasElement);
    yield* perform(() =>
      waitFor(() =>
        expect(
          dialog.getByText(
            "Connect to a SoulFire server to purchase or import resources.",
          ),
        ).toBeVisible(),
      ),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Create a Webshare account" }),
      ).toHaveAttribute(
        "href",
        expect.stringContaining("referral_code=36gneippfiwt"),
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Connect Webshare" })),
    );
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Load proxies" }),
      ).toBeDisabled(),
    );
    yield* perform(() => expect(requests).toHaveLength(0));
  }),
};

export const FailedSaveRetainsLoadedProxies: Story = {
  args: { onImport: fn().mockRejectedValue(new Error("Server disconnected")) },
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    mocked(args.onImport).mockRejectedValueOnce(
      new Error("Server disconnected"),
    );
    const dialog = yield* openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    yield* perform(() =>
      userEvent.type(dialog.getByLabelText("API key"), "test-key"),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
      ),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Continue" })),
    );
    yield* perform(() =>
      userEvent.click(dialog.getByRole("button", { name: "Load proxies" })),
    );
    const importButton = yield* perform(() =>
      dialog.findByRole("button", {
        name: "Import 1 proxy",
      }),
    );
    yield* perform(() => waitFor(() => expect(importButton).toBeEnabled()));
    yield* perform(() => userEvent.click(importButton));
    yield* perform(() => expect(args.onImport).toHaveBeenCalledTimes(1));
    const alert = yield* perform(() => dialog.findByRole("alert"));
    yield* perform(() =>
      expect(alert).toHaveTextContent(
        "Could not save proxies to this project.",
      ),
    );
    yield* perform(() =>
      expect(
        dialog.getByRole("button", { name: "Import 1 proxy" }),
      ).toBeEnabled(),
    );
    yield* perform(() => expect(args.onOpenChange).not.toHaveBeenCalled());
  }),
};
