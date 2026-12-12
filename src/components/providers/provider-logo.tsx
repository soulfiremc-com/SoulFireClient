import altsMc from "@/assets/providers/altsmc.webp";
import brightData from "@/assets/providers/brightdata.png";
import decodo from "@/assets/providers/decodo.svg";
import fernan from "@/assets/providers/fernan.webp";
import flameProxies from "@/assets/providers/flameproxies.svg";
import flashProxy from "@/assets/providers/flashproxy.webp";
import g2g from "@/assets/providers/g2g.webp";
import iproyal from "@/assets/providers/iproyal.svg";
import kynoSelling from "@/assets/providers/kynoselling.webp";
import legionProxy from "@/assets/providers/legionproxy.png";
import localts from "@/assets/providers/localts.webp";
import loopway from "@/assets/providers/loopway.svg";
import nicealts from "@/assets/providers/nicealts.webp";
import oxylabs from "@/assets/providers/oxylabs.png";
import plainProxies from "@/assets/providers/plainproxies.png";
import proxyScrape from "@/assets/providers/proxyscrape.svg";
import proxySeller from "@/assets/providers/proxyseller.webp";
import ravealts from "@/assets/providers/ravealts.webp";
import serpProxies from "@/assets/providers/serpproxies.svg";
import shibaMc from "@/assets/providers/shibamc.webp";
import thordata from "@/assets/providers/thordata.png";
import webshare from "@/assets/providers/webshare.svg";
import { cn } from "@/lib/utils.tsx";

// `fill` logos carry their own background and fill the whole tile.
const LOGOS: Record<string, { src: string; fill?: boolean }> = {
  // AltsMC keeps the alts-fast id from its listing on soulfiremc.com.
  "alts-fast": { src: altsMc },
  "bright-data": { src: brightData, fill: true },
  decodo: { src: decodo },
  fernan: { src: fernan, fill: true },
  flameproxies: { src: flameProxies },
  flashproxy: { src: flashProxy, fill: true },
  g2g: { src: g2g },
  iproyal: { src: iproyal },
  kynoselling: { src: kynoSelling, fill: true },
  legionproxy: { src: legionProxy },
  localts: { src: localts, fill: true },
  loopway: { src: loopway, fill: true },
  nicealts: { src: nicealts, fill: true },
  oxylabs: { src: oxylabs, fill: true },
  plainproxies: { src: plainProxies },
  "proxy-seller": { src: proxySeller },
  proxyscrape: { src: proxyScrape },
  ravealts: { src: ravealts, fill: true },
  serpproxies: { src: serpProxies, fill: true },
  shibamc: { src: shibaMc },
  thordata: { src: thordata },
  webshare: { src: webshare },
};

export function ProviderLogo({
  providerId,
  className,
}: {
  providerId: string;
  className?: string;
}) {
  const logo = LOGOS[providerId];
  return (
    <span
      data-provider={providerId}
      className={cn(
        "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-provider-tile ring-1 ring-foreground/10",
        className,
      )}
    >
      {logo && (
        <img
          src={logo.src}
          alt=""
          draggable={false}
          className={cn(
            "size-full",
            logo.fill ? "object-cover" : "object-contain p-1.5",
          )}
        />
      )}
    </span>
  );
}
