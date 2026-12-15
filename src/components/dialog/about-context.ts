import { createContext, use } from "react";

interface AboutContextValue {
  openAbout: () => void;
}

export const AboutContext = createContext<AboutContextValue | null>(null);

export function useAboutContext() {
  return use(AboutContext);
}
