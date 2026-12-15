import { createContext, use } from "react";

interface CookieConsentContextValue {
  openCookiePreferences: () => void;
}

export const CookieConsentContext =
  createContext<CookieConsentContextValue | null>(null);

export function useCookieConsentContext() {
  return use(CookieConsentContext);
}
