import { Effect } from "effect";
import { forkApp } from "@/lib/runtime";
import type { Locale } from "date-fns";
import { useEffect, useReducer } from "react";
import { useTranslation } from "react-i18next";
import {
  getLoadedDateFnsLocale,
  isDateFnsLocaleLoaded,
  loadDateFnsLocale,
} from "@/lib/date-fns-locale.ts";

export function useDateFnsLocale(): Locale {
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const [, rerender] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    if (isDateFnsLocaleLoaded(language)) return undefined;

    const fiber = forkApp(
      loadDateFnsLocale(language).pipe(
        Effect.tap(() => Effect.sync(rerender)),
        Effect.catch(() => Effect.logDebug("Using the fallback date locale")),
      ),
    );
    return () => {
      fiber.interruptUnsafe();
    };
  }, [language]);

  return getLoadedDateFnsLocale(language);
}
