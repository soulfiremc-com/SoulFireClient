import { createContext, use } from "react";

interface CookieConsentContextValue {
  openCookiePreferences: () => void;
}

export const CookieConsentContext =
  createContext<CookieConsentContextValue | null>(null);

export function useCookieConsentContext(): CookieConsentContextValue {
  const value = use(CookieConsentContext);
  if (value === null)
    // oxlint-disable-next-line effect-native/no-throw -- React must surface a missing provider during render to the nearest error boundary.
    throw new Error("CookieConsentContext is used outside its provider");
  return value;
}
