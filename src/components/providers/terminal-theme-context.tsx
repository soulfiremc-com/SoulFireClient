import { assertDefined } from "@/lib/assert-defined";
import { createContext, use } from "react";

interface TerminalThemeContextValue {
  value: string;
  setter: (value: string) => void;
}

export const TerminalThemeContext =
  createContext<TerminalThemeContextValue | null>(null);

export function useTerminalThemeContext(): TerminalThemeContextValue {
  return assertDefined(
    use(TerminalThemeContext),
    "TerminalThemeContext is used outside its provider",
  );
}
