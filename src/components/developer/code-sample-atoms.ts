import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import type { CodeLanguage } from "@/lib/code-highlighter.ts";

/**
 * Highlighted lines of a code sample. The highlighter loads on first use, so
 * it stays out of the main bundle. A failure leaves the sample as plain text.
 */
export const highlightedCodeAtom = Atom.family((language: CodeLanguage) =>
  Atom.family((code: string) =>
    Atom.make(
      Effect.promise(() => import("@/lib/code-highlighter.ts")).pipe(
        Effect.flatMap(({ highlightCode }) => highlightCode(code, language)),
      ),
    ),
  ),
);
