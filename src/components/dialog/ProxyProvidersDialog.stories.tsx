import { Option } from "effect";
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
    globalThis.fetch = async (input, options) => {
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
            return Response.json({ detail: "Invalid mode" }, { status: 400 });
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
      throw new Error(`Unexpected request: ${url}`);
    };
    return () => {
      globalThis.fetch = original;
    };
  },
} satisfies Meta<typeof ProxyProvidersDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

async function openProvider(
  canvasElement: HTMLElement,
  userEvent: { click: UserEvent["click"] },
  name: string,
  action: string,
) {
  const dialog = await settledDialog(canvasElement);
  await userEvent.click(
    dialog.getByRole("radio", { name: new RegExp(name, "u") }),
  );
  await userEvent.click(dialog.getByRole("button", { name: action }));
  return dialog;
}

export const ResidentialWebshareUsesBackbone: Story = {
  parameters: { residentialWebshare: true },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await userEvent.click(dialog.getByRole("button", { name: "Continue" }));
    await userEvent.click(dialog.getByRole("button", { name: "Load proxies" }));
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Choose it under Product",
    );
    await userEvent.click(dialog.getByRole("combobox", { name: "Product" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Residential backbone" }),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Load proxies" }));
    await expect(await dialog.findByText("p.webshare.io:1080")).toBeVisible();
  },
};

export const ImportExisting: Story = {
  play: async ({ args, canvasElement, userEvent }) => {
    const dialog = await openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    const next = dialog.getByRole("button", { name: "Continue" });
    await expect(next).toBeDisabled();
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await userEvent.click(next);
    await expect(requests).toHaveLength(0);
    await expect(localStorage.getItem("webshare-api-key")).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Load proxies" }));
    await expect(
      await dialog.findByText(
        "1 proxy is ready to import. Existing entries will be skipped.",
      ),
    ).toBeVisible();
    await expect(dialog.getByText("192.0.2.1:1080")).toBeVisible();
    await expect(dialog.queryByText("test-password")).not.toBeInTheDocument();
    await expect(requests[0]?.authorization).toBe("Token test-key");
    // The key is saved only after Webshare accepted it.
    await expect(localStorage.getItem("webshare-api-key")).toBe("test-key");
    await expect(args.onImport).not.toHaveBeenCalled();
    await userEvent.click(
      dialog.getByRole("button", { name: "Import 1 proxy" }),
    );
    await expect(args.onImport).toHaveBeenCalledWith(
      [
        {
          type: ProxyProto_Type.SOCKS5,
          address: "inet://192.0.2.1:1080",
          username: "test-user",
          password: "test-password",
        },
      ],
      "webshare",
    );
    // The dialog closes once the import settles.
    await waitFor(() => expect(args.onOpenChange).toHaveBeenCalledWith(false));
  },
};

export const PurchaseWithAffiliate: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await openProvider(
      canvasElement,
      userEvent,
      "Proxy-Seller",
      "Buy with Proxy-Seller",
    );
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Continue" }));
    await expect(
      dialog.getByRole("button", { name: "Buy with provider balance" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      dialog.getByLabelText("Affiliate or discount code"),
    ).toHaveValue("SOULFIREMC");
    await userEvent.click(dialog.getByRole("button", { name: "Check price" }));
    const purchase = await dialog.findByRole("button", {
      name: "Purchase for 1.8 USD",
    });
    await expect(dialog.getByText("38.2 USD")).toBeVisible();
    await expect(
      requests.some((entry) => entry.url.endsWith("/order/make")),
    ).toBe(false);
    await userEvent.click(purchase);
    await expect(
      await dialog.findByText("Order order-456 created"),
    ).toBeVisible();
    const made = requests.filter((entry) => entry.url.endsWith("/order/make"));
    await expect(made).toHaveLength(1);
    await expect(
      parseJson(made[0]?.body ?? "null").pipe(Option.getOrNull),
    ).toMatchObject({
      coupon: "SOULFIREMC",
      paymentId: "balance",
    });
    await userEvent.click(dialog.getByRole("button", { name: "Load proxies" }));
    await expect(
      await dialog.findByRole("button", { name: "Import 1 proxy" }),
    ).toBeEnabled();
    await expect(requests.at(-1)?.url).toContain("orderId=order-456");
  },
};

export const InsufficientBalanceOffersTopUp: Story = {
  parameters: { sellerBalance: 1 },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await openProvider(
      canvasElement,
      userEvent,
      "Proxy-Seller",
      "Buy with Proxy-Seller",
    );
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Continue" }));
    await expect(
      dialog.getByRole("button", { name: "Buy with provider balance" }),
    ).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(dialog.getByRole("button", { name: "Check price" }));
    await expect(
      await dialog.findByRole("button", { name: "Purchase for 1.8 USD" }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: "Add funds at Proxy-Seller" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("partner=GRJY71PA3XWPPP"),
    );
  },
};

export const CheckoutOnlyProvider: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await settledDialog(canvasElement);
    await userEvent.click(
      dialog.getByRole("button", { name: /Checkout only/u }),
    );
    await expect(dialog.queryByRole("radio", { name: /Webshare/u })).toBeNull();
    await userEvent.click(dialog.getByRole("radio", { name: /FlameProxies/u }));
    await expect(
      dialog.getByRole("button", { name: "Open FlameProxies checkout" }),
    ).toHaveAttribute("href", expect.stringContaining("referral=42M1SH76"));
    await expect(
      dialog.queryByRole("button", { name: /Connect|Buy with/u }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(dialog.getByText(/Buy on the provider's site/u)).toBeVisible(),
    );
  },
};

export const SavedWebshareKey: Story = {
  parameters: { savedWebshareKey: "saved-key" },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    await expect(dialog.getByLabelText("API key")).toHaveValue("saved-key");
    await expect(
      dialog.getByText(/SoulFire saves this API key on this device/u),
    ).toBeVisible();
    await userEvent.click(
      dialog.getByRole("button", { name: "Forget saved key" }),
    );
    await expect(dialog.getByLabelText("API key")).toHaveValue("");
    await expect(localStorage.getItem("webshare-api-key")).toBeNull();
    await expect(
      dialog.getByRole("button", { name: "Continue" }),
    ).toBeDisabled();
    await expect(requests).toHaveLength(0);
  },
};

export const ChangeProviderClearsCredentials: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await userEvent.click(
      dialog.getByRole("button", { name: "All providers" }),
    );
    await userEvent.click(dialog.getByRole("radio", { name: /Thordata/u }));
    await expect(dialog.getByText("THORDATA")).toBeVisible();
    await userEvent.click(
      dialog.getByRole("button", { name: "Connect Thordata" }),
    );
    await expect(dialog.getByLabelText("API key")).toHaveValue("");
    await expect(dialog.getByLabelText("Account sign")).toBeVisible();
  },
};

export const DemoMode: Story = {
  args: { canImport: false },
  play: async ({ canvasElement, userEvent }) => {
    const dialog = await settledDialog(canvasElement);
    await waitFor(() =>
      expect(
        dialog.getByText(
          "Connect to a SoulFire server to purchase or import resources.",
        ),
      ).toBeVisible(),
    );
    await expect(
      dialog.getByRole("button", { name: "Create a Webshare account" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("referral_code=36gneippfiwt"),
    );
    await userEvent.click(
      dialog.getByRole("button", { name: "Connect Webshare" }),
    );
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Continue" }));
    await expect(
      dialog.getByRole("button", { name: "Load proxies" }),
    ).toBeDisabled();
    await expect(requests).toHaveLength(0);
  },
};

export const FailedSaveRetainsLoadedProxies: Story = {
  args: { onImport: fn().mockRejectedValue(new Error("Server disconnected")) },
  play: async ({ args, canvasElement, userEvent }) => {
    mocked(args.onImport).mockRejectedValueOnce(
      new Error("Server disconnected"),
    );
    const dialog = await openProvider(
      canvasElement,
      userEvent,
      "Webshare",
      "Connect Webshare",
    );
    await userEvent.type(dialog.getByLabelText("API key"), "test-key");
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Continue" })).toBeEnabled(),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Continue" }));
    await userEvent.click(dialog.getByRole("button", { name: "Load proxies" }));
    const importButton = await dialog.findByRole("button", {
      name: "Import 1 proxy",
    });
    await waitFor(() => expect(importButton).toBeEnabled());
    await userEvent.click(importButton);
    await expect(args.onImport).toHaveBeenCalledTimes(1);
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Could not save proxies to this project.",
    );
    await expect(
      dialog.getByRole("button", { name: "Import 1 proxy" }),
    ).toBeEnabled();
    await expect(args.onOpenChange).not.toHaveBeenCalled();
  },
};
