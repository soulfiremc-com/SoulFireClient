import type { OutboundLinkTracking } from "@/lib/analytics-events.ts";

export type ProxyProviderId =
  | "webshare"
  | "proxy-seller"
  | "proxyscrape"
  | "iproyal"
  | "decodo"
  | "oxylabs"
  | "thordata";

export type ProviderCapability = "buy" | "import" | "recover" | "checkout";
export type ProviderRequirement =
  | "apiKey"
  | "proxyLogin"
  | "accountSign"
  | "orderId"
  | "subaccountId"
  | "balance";

export interface ResourceProvider {
  id: string;
  name: string;
  url: string;
  /** The link or coupon credits SoulFire, for `outbound_link_clicked`. */
  affiliate: boolean;
  coupon?: string;
  connection?: ProxyProviderId;
  docs?: string;
  capabilities: ProviderCapability[];
  needs: ProviderRequirement[];
  // Product types and listed facts from the soulfiremc.com provider listings.
  tags: string[];
  // A translated `providers.catalog.<id>.offer` exists for this provider.
  hasOffer?: boolean;
}

// Keep referral identifiers aligned with soulfiremc.com provider listings.
export const PROXY_PROVIDERS: [ResourceProvider, ...ResourceProvider[]] = [
  {
    id: "webshare",
    name: "Webshare",
    url: "https://www.webshare.io/?referral_code=36gneippfiwt&utm_source=soulfire-client",
    affiliate: true,
    connection: "webshare",
    docs: "https://apidocs.webshare.io/proxy-list/list",
    capabilities: ["import"],
    needs: ["apiKey"],
    tags: ["residential", "datacenter", "freeTier"],
  },
  {
    id: "proxy-seller",
    name: "Proxy-Seller",
    url: "https://proxy-seller.com/?partner=GRJY71PA3XWPPP&utm_source=soulfiremc&utm_medium=referral&utm_campaign=partner_promo",
    affiliate: true,
    coupon: "SOULFIREMC",
    connection: "proxy-seller",
    docs: "https://docs.proxy-seller.com/api-v2/authorization",
    capabilities: ["buy", "import"],
    needs: ["apiKey", "balance"],
    tags: ["datacenter", "isp", "ipv6"],
    hasOffer: true,
  },
  {
    id: "proxyscrape",
    name: "ProxyScrape",
    url: "https://proxyscrape.com/?ref=mge4mtc&utm_source=soulfire-client",
    affiliate: true,
    connection: "proxyscrape",
    docs: "https://docs.proxyscrape.com/api/account/authentication",
    capabilities: ["import"],
    needs: ["apiKey", "subaccountId"],
    tags: ["datacenter", "residential"],
  },
  {
    id: "iproyal",
    name: "IPRoyal",
    url: "https://iproyal.com/?r=soulfire&utm_source=soulfire-client",
    affiliate: true,
    connection: "iproyal",
    docs: "https://docs.iproyal.com/proxies/isp/api",
    capabilities: ["import"],
    needs: ["apiKey", "orderId"],
    tags: ["isp", "datacenter", "residential"],
  },
  {
    id: "decodo",
    name: "Decodo",
    url: "https://visit.decodo.com/K0rr7e?utm_source=soulfire-client",
    affiliate: true,
    connection: "decodo",
    docs: "https://help.decodo.com/api-reference/endpoints/generate-custom-back-connect-endpoints",
    capabilities: ["import"],
    needs: ["proxyLogin"],
    tags: ["residential", "datacenter"],
  },
  {
    id: "oxylabs",
    name: "Oxylabs",
    url: "https://oxylabs.go2cloud.org/aff_c?offer_id=7&aff_id=1896&url_id=144&utm_source=soulfire-client",
    affiliate: true,
    connection: "oxylabs",
    docs: "https://developers.oxylabs.io/products/proxies/dedicated-datacenter-proxies/enterprise/proxy-lists",
    capabilities: ["import"],
    needs: ["proxyLogin", "orderId"],
    tags: ["datacenter", "residential"],
  },
  {
    id: "thordata",
    name: "Thordata",
    url: "https://affiliate.thordata.com/soulfire?utm_source=soulfire-client",
    affiliate: true,
    coupon: "THORDATA",
    connection: "thordata",
    docs: "https://doc.thordata.com/interface-documentation/public-api-new/instructions-for-use",
    capabilities: ["import"],
    needs: ["apiKey", "accountSign"],
    tags: ["isp", "residential", "mobile"],
    hasOffer: true,
  },
  {
    id: "bright-data",
    name: "Bright Data",
    // The website dropped the broken Bright Data referral, so this link
    // does not credit SoulFire.
    url: "https://brightdata.com/?utm_source=soulfire-client",
    affiliate: false,
    capabilities: ["checkout"],
    needs: [],
    tags: ["residential", "datacenter", "mobile"],
  },
  {
    id: "legionproxy",
    name: "LegionProxy",
    url: "https://legionproxy.io/?utm_source=github&utm_campaign=soulfire",
    affiliate: false,
    capabilities: ["checkout"],
    needs: [],
    tags: ["residential", "isp", "datacenter"],
  },
  {
    id: "plainproxies",
    name: "PlainProxies",
    url: "https://dashboard.plainproxies.com/?ref=wTOIS7dS&utm_source=soulfire-client",
    affiliate: true,
    capabilities: ["checkout"],
    needs: [],
    tags: ["residential", "datacenter", "isp"],
  },
  {
    id: "flameproxies",
    name: "FlameProxies",
    url: "https://flameproxies.com/register?referral=42M1SH76&utm_source=soulfire-client",
    affiliate: true,
    capabilities: ["checkout"],
    needs: [],
    tags: ["residential", "mobile", "datacenter"],
  },
  {
    id: "flashproxy",
    name: "FlashProxy",
    url: "https://flashproxy.com/auth/register?r=3iBXdeFq44ez75bmNsOr6P04l4x1&utm_source=soulfire-client",
    affiliate: true,
    capabilities: ["checkout"],
    needs: [],
    tags: ["residential", "isp", "mobile"],
  },
  {
    id: "loopway",
    name: "Loopway",
    url: "https://app.loopway.io/sign-up?ref=soulfire",
    affiliate: true,
    capabilities: ["checkout"],
    needs: [],
    tags: ["residential", "mobile", "freeTier"],
  },
  {
    id: "serpproxies",
    name: "SerpProxies",
    url: "https://app.serpproxies.com/sign-up?ref=soulfire",
    affiliate: true,
    capabilities: ["checkout"],
    needs: [],
    tags: ["residential", "mobile", "freeTier"],
  },
];

export const ACCOUNT_PROVIDERS: [ResourceProvider, ...ResourceProvider[]] = [
  {
    id: "ravealts",
    name: "Ravealts",
    url: "https://ravealts.com?via=soulfire",
    affiliate: true,
    coupon: "SOULFIRE",
    // Ravealts has no public purchase API. The gallery shows its live stock.
    capabilities: ["checkout"],
    needs: [],
    tags: ["cookieAccounts", "fullAccess", "instantDelivery"],
    hasOffer: true,
  },
  {
    id: "fernan",
    name: "Fernan's Club",
    url: "https://fernan.club",
    affiliate: true,
    coupon: "SOULFIRE",
    docs: "https://fernan.club/api",
    capabilities: ["buy", "import", "recover"],
    needs: ["apiKey", "balance"],
    tags: ["cookieAccounts", "fullAccess"],
    hasOffer: true,
  },
  {
    id: "localts",
    name: "Localts",
    url: "https://localts.store/?campaign=soulfire",
    affiliate: true,
    docs: "https://localts.store/api-docs",
    capabilities: ["buy", "import", "recover"],
    needs: ["apiKey", "balance"],
    tags: ["cookieAccounts", "fullAccess"],
    hasOffer: true,
  },
  {
    id: "alts-fast",
    name: "AltsMC",
    url: "https://altsmc.com/?referral=SOULFIRE",
    affiliate: true,
    docs: "https://altsmc.com/profile?tab=api-keys",
    // Deliveries are recovery codes that users secure before they sign in,
    // so AltsMC buys and recovers orders but cannot import them directly.
    capabilities: ["buy", "recover"],
    needs: ["apiKey", "balance"],
    tags: ["fullAccess", "instantDelivery"],
    hasOffer: true,
  },
  {
    id: "nicealts",
    name: "Nicealts",
    url: "https://nicealts.com",
    affiliate: false,
    docs: "https://docs.nicealts.com",
    capabilities: ["buy", "import", "recover"],
    needs: ["apiKey", "balance"],
    tags: ["cookieAccounts", "instantDelivery"],
  },
  {
    id: "kynoselling",
    name: "KynoSelling",
    url: "https://kynoselling.xyz/?ref=SOULFIRE",
    affiliate: true,
    coupon: "SOULFIRE10",
    capabilities: ["checkout"],
    needs: [],
    tags: ["cookieAccounts", "fullAccess"],
    hasOffer: true,
  },
  {
    id: "g2g",
    name: "G2G",
    url: "https://www.g2g.com/r/f9dcd2c282ff4d989cc083c4bed2424a",
    affiliate: true,
    capabilities: ["checkout"],
    needs: [],
    tags: ["marketplace", "fullAccess"],
  },
  {
    id: "shibamc",
    name: "Shiba Market Club",
    url: "https://shibamc.club/r/SOULFIRE",
    affiliate: true,
    capabilities: ["checkout"],
    needs: [],
    tags: ["marketplace", "fullAccess"],
  },
];

/** How a provider link appears in `outbound_link_clicked`. */
export function providerLinkTracking(
  provider: ResourceProvider,
  placement: string,
  position: number | null = null,
): OutboundLinkTracking {
  return {
    placement,
    partnerId: provider.id,
    category: PROXY_PROVIDERS.some((entry) => entry.id === provider.id)
      ? "proxy"
      : "account",
    position,
    isAffiliate: provider.affiliate,
  };
}
