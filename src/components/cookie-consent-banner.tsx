import { CookieIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "@/components/external-link";
import { Button } from "@/components/ui/button";

export function CookieConsentBanner({
  onAccept,
  onDecline,
  onClose,
}: {
  onAccept: () => void;
  onDecline: () => void;
  onClose?: (() => void) | undefined;
}) {
  const { t } = useTranslation("common");
  const titleId = useId();

  return (
    <section
      data-cookie-consent-banner=""
      aria-labelledby={titleId}
      className="ph-no-capture relative shrink-0 border-t bg-card text-card-foreground"
    >
      <div className="mx-auto flex max-h-[45dvh] max-w-6xl flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:gap-6">
        <div className="flex min-h-0 min-w-0 flex-col gap-1 overflow-y-auto text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 id={titleId} className="flex items-center gap-2 font-semibold">
              <CookieIcon aria-hidden="true" className="size-4" />
              {t("analyticsConsent.title")}
            </h2>
            <ExternalLink
              href="https://soulfiremc.com/privacy-policy"
              className="underline underline-offset-4"
            >
              {t("analyticsConsent.privacyPolicy")}
            </ExternalLink>
            <ExternalLink
              href="https://soulfiremc.com/cookie-policy"
              className="underline underline-offset-4"
            >
              {t("analyticsConsent.cookiePolicy")}
            </ExternalLink>
          </div>
          <p className="text-muted-foreground">
            {t("analyticsConsent.description")}{" "}
            {t("analyticsConsent.cookieless")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button type="button" size="lg" variant="outline" onClick={onDecline}>
            {t("analyticsConsent.decline")}
          </Button>
          <Button type="button" size="lg" variant="outline" onClick={onAccept}>
            {t("analyticsConsent.accept")}
          </Button>
          {onClose && (
            <Button type="button" size="lg" variant="ghost" onClick={onClose}>
              {t("close")}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
