import { useAtomSet } from "@effect/atom-react";
import { useCallback } from "react";
import { copyToClipboardAtom } from "@/lib/clipboard-atoms.ts";

export function useCopyToClipboard(options?: { sensitive?: boolean }) {
  const sensitive = options?.sensitive ?? false;
  const copy = useAtomSet(copyToClipboardAtom, { mode: "promise" });

  // Resolves to whether the copy worked, so callers can confirm it in place.
  return useCallback(
    (text: string) => copy({ text, sensitive }),
    [copy, sensitive],
  );
}
