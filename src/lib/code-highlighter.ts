import { Effect } from "effect";
import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { appManagedRuntime } from "@/lib/runtime.ts";

export type CodeLanguage =
  | "typescript"
  | "python"
  | "shellscript"
  | "powershell";

let highlighter: Promise<HighlighterCore> | undefined;

function getHighlighter() {
  highlighter ??= createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    themes: [
      import("shiki/themes/github-light-high-contrast.mjs"),
      import("shiki/themes/github-dark-high-contrast.mjs"),
    ],
    langs: [
      import("shiki/langs/typescript.mjs"),
      import("shiki/langs/python.mjs"),
      import("shiki/langs/shellscript.mjs"),
      import("shiki/langs/powershell.mjs"),
    ],
  });
  return highlighter;
}

const highlight = Effect.fn("highlightCode")(function* (
  code: string,
  language: CodeLanguage,
) {
  const engine = yield* Effect.promise(() => getHighlighter());
  const lines = engine.codeToTokensWithThemes(code, {
    lang: language,
    themes: {
      light: "github-light-high-contrast",
      dark: "github-dark-high-contrast",
    },
  });
  const sourceLines = code.split(/(\r?\n)/u);
  let offset = 0;
  return lines.map((tokens, index) => {
    const start = offset;
    const newline = sourceLines[index * 2 + 1] ?? "";
    offset += (sourceLines[index * 2]?.length ?? 0) + newline.length;
    return { offset: start, tokens, newline };
  });
});

export function highlightCode(code: string, language: CodeLanguage) {
  // oxlint-disable-next-line eslint/no-restricted-properties -- code-sample imports the highlighter lazily in a React effect and awaits this Promise.
  return appManagedRuntime.runPromise(highlight(code, language));
}
