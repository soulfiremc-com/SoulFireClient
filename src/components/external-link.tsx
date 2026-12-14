import { useAtomSet } from "@effect/atom-react";
import type {
  AnchorHTMLAttributes,
  DetailedHTMLProps,
  MouseEvent,
} from "react";
import {
  type OutboundLinkTracking,
  outboundLinkProperties,
} from "@/lib/analytics-events.ts";
import { isDesktopApp } from "@/lib/desktop.ts";
import { openExternalLinkAtom } from "@/lib/desktop-atoms.ts";
import { captureEvent } from "@/lib/posthog.ts";

type ExternalLinkProps = Omit<
  DetailedHTMLProps<AnchorHTMLAttributes<HTMLAnchorElement>, HTMLAnchorElement>,
  "target"
> & {
  /**
   * Describes the link in `outbound_link_clicked`. Without it, the placement
   * falls back to the link's `utm_campaign`.
   */
  tracking?: OutboundLinkTracking;
};

function reportOutboundClick(
  href: string | undefined,
  tracking: OutboundLinkTracking | undefined,
) {
  if (!href) return;
  const properties = outboundLinkProperties(href, tracking);
  if (properties !== null) captureEvent("outbound_link_clicked", properties);
}

export function ExternalLink({
  href,
  onClick,
  onAuxClick,
  rel,
  tracking,
  ...props
}: ExternalLinkProps) {
  const openExternal = useAtomSet(openExternalLinkAtom);
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;

    event.stopPropagation();
    reportOutboundClick(href, tracking);
    if (href && isDesktopApp()) {
      event.preventDefault();
      openExternal(href);
    }
  };

  // A middle click opens the link in a new tab without a click event.
  const handleAuxClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onAuxClick?.(event);
    if (event.defaultPrevented || event.button !== 1) return;
    reportOutboundClick(href, tracking);
  };

  return (
    // oxlint-disable-next-line jsx-a11y/anchor-has-content -- the link text arrives through the spread props
    <a
      {...props}
      href={href}
      onClick={handleClick}
      onAuxClick={handleAuxClick}
      rel={rel ?? "noopener noreferrer"}
      // oxlint-disable-next-line react/jsx-no-target-blank -- rel defaults to "noopener noreferrer", and no caller overrides it
      target="_blank"
    />
  );
}
