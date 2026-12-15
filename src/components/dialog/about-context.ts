import { createContext, use } from "react";

interface AboutContextValue {
  openAbout: () => void;
}

export const AboutContext = createContext<AboutContextValue | null>(null);

export function useAboutContext(): AboutContextValue {
  const value = use(AboutContext);
  if (value === null)
    // oxlint-disable-next-line effect-native/no-throw -- React must surface a missing provider during render to the nearest error boundary.
    throw new Error("AboutContext is used outside its provider");
  return value;
}
