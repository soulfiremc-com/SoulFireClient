import { createContext, use } from "react";

interface TerminalThemeContextValue {
  value: string;
  setter: (value: string) => void;
}

export const TerminalThemeContext =
  createContext<TerminalThemeContextValue | null>(null);

export function useTerminalThemeContext() {
  return use(TerminalThemeContext);
}
