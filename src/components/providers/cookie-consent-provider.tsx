import { type ReactNode, useEffect, useMemo, useState } from "react";
import { CookieConsentBanner } from "@/components/cookie-consent-banner";
import { useAnalyticsConsent } from "@/hooks/use-analytics-consent";
import { analyticsConsent, isPostHogConfigured } from "@/lib/posthog";
import { CookieConsentContext } from "./cookie-consent-context.ts";

export function CookieConsentProvider({ children }: { children: ReactNode }) {
  const consent = useAnalyticsConsent();
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const value = useMemo(
    () => ({
      openCookiePreferences: () => {
        setPreferencesOpen(true);
      },
    }),
    [],
  );

  useEffect(() => {
    if (!isPostHogConfigured) return undefined;
    const consentKey = `__ph_opt_in_out_${import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN}`;
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === consentKey) {
        // Reinitialize the SDK so another tab's choice also clears old identity.
        globalThis.location.reload();
      }
    };
    globalThis.addEventListener("storage", onStorage);
    return () => {
      globalThis.removeEventListener("storage", onStorage);
    };
  }, []);

  function choose(accepted: boolean) {
    analyticsConsent.setConsent(accepted);
    setPreferencesOpen(false);
  }

  return (
    <CookieConsentContext value={value}>
      {children}
      {isPostHogConfigured && (consent === "pending" || preferencesOpen) && (
        <CookieConsentBanner
          onAccept={() => {
            choose(true);
          }}
          onDecline={() => {
            choose(false);
          }}
          onClose={
            consent === "pending"
              ? undefined
              : () => {
                  setPreferencesOpen(false);
                }
          }
        />
      )}
    </CookieConsentContext>
  );
}
