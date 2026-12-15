import { assertDefined } from "@/lib/assert-defined";
import { createContext, use } from "react";

interface AboutContextValue {
  openAbout: () => void;
}

export const AboutContext = createContext<AboutContextValue | null>(null);

export function useAboutContext(): AboutContextValue {
  return assertDefined(
    use(AboutContext),
    "AboutContext is used outside its provider",
  );
}
