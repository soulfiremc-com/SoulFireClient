import { assertDefined } from "@/lib/assert-defined";
import { createContext, use } from "react";

interface CookieConsentContextValue {
  openCookiePreferences: () => void;
}

export const CookieConsentContext =
  createContext<CookieConsentContextValue | null>(null);

export function useCookieConsentContext(): CookieConsentContextValue {
  return assertDefined(
    use(CookieConsentContext),
    "CookieConsentContext is used outside its provider",
  );
}
