import { TaggedError as TaggedFailure } from "effect/Schema";
import { Effect, Record as Rec, Schema } from "effect";
import type { Locale } from "date-fns";
import { enUS } from "date-fns/locale/en-US";

// Each entry is a separate chunk, so the app only downloads the date-fns
// locale for the active language. Languages without an entry use enUS.
class LocaleLoadError extends TaggedFailure<
  LocaleLoadError,
  { readonly brand: unique symbol }
>()("LocaleLoadError", { cause: Schema.Defect() }) {}
function loadChunk<T>(load: () => Promise<T>) {
  return Effect.tryPromise({
    try: load,
    catch: (cause) => LocaleLoadError.make({ cause }),
  });
}
type LocaleLoad = Effect.Effect<Locale, LocaleLoadError>;
const localeLoaders: Record<string, LocaleLoad> = {
  "az-AZ": loadChunk(() => import("date-fns/locale/az")).pipe(
    Effect.map((m) => m.az),
  ),
  "cs-CZ": loadChunk(() => import("date-fns/locale/cs")).pipe(
    Effect.map((m) => m.cs),
  ),
  "de-DE": loadChunk(() => import("date-fns/locale/de")).pipe(
    Effect.map((m) => m.de),
  ),
  "es-ES": loadChunk(() => import("date-fns/locale/es")).pipe(
    Effect.map((m) => m.es),
  ),
  "fi-FI": loadChunk(() => import("date-fns/locale/fi")).pipe(
    Effect.map((m) => m.fi),
  ),
  "fr-FR": loadChunk(() => import("date-fns/locale/fr")).pipe(
    Effect.map((m) => m.fr),
  ),
  "hi-IN": loadChunk(() => import("date-fns/locale/hi")).pipe(
    Effect.map((m) => m.hi),
  ),
  "id-ID": loadChunk(() => import("date-fns/locale/id")).pipe(
    Effect.map((m) => m.id),
  ),
  "it-IT": loadChunk(() => import("date-fns/locale/it")).pipe(
    Effect.map((m) => m.it),
  ),
  "ja-JP": loadChunk(() => import("date-fns/locale/ja")).pipe(
    Effect.map((m) => m.ja),
  ),
  "ko-KR": loadChunk(() => import("date-fns/locale/ko")).pipe(
    Effect.map((m) => m.ko),
  ),
  "nl-NL": loadChunk(() => import("date-fns/locale/nl")).pipe(
    Effect.map((m) => m.nl),
  ),
  "pl-PL": loadChunk(() => import("date-fns/locale/pl")).pipe(
    Effect.map((m) => m.pl),
  ),
  "pt-BR": loadChunk(() => import("date-fns/locale/pt-BR")).pipe(
    Effect.map((m) => m.ptBR),
  ),
  "ru-RU": loadChunk(() => import("date-fns/locale/ru")).pipe(
    Effect.map((m) => m.ru),
  ),
  "sk-SK": loadChunk(() => import("date-fns/locale/sk")).pipe(
    Effect.map((m) => m.sk),
  ),
  "sv-SE": loadChunk(() => import("date-fns/locale/sv")).pipe(
    Effect.map((m) => m.sv),
  ),
  "th-TH": loadChunk(() => import("date-fns/locale/th")).pipe(
    Effect.map((m) => m.th),
  ),
  "tr-TR": loadChunk(() => import("date-fns/locale/tr")).pipe(
    Effect.map((m) => m.tr),
  ),
  "uk-UA": loadChunk(() => import("date-fns/locale/uk")).pipe(
    Effect.map((m) => m.uk),
  ),
  "vi-VN": loadChunk(() => import("date-fns/locale/vi")).pipe(
    Effect.map((m) => m.vi),
  ),
  "zh-CN": loadChunk(() => import("date-fns/locale/zh-CN")).pipe(
    Effect.map((m) => m.zhCN),
  ),
  "zh-TW": loadChunk(() => import("date-fns/locale/zh-TW")).pipe(
    Effect.map((m) => m.zhTW),
  ),
};

const loadedLocales = new Map<string, Locale>();

export function getLoadedDateFnsLocale(language: string): Locale {
  return loadedLocales.get(language) ?? enUS;
}

export function isDateFnsLocaleLoaded(language: string): boolean {
  return loadedLocales.has(language) || !Rec.has(localeLoaders, language);
}

const pendingLocales = new Map<string, LocaleLoad>();

export const loadDateFnsLocale = Effect.fn("loadDateFnsLocale")(function* (
  language: string,
) {
  const cached = loadedLocales.get(language);
  if (cached) return cached;
  const loader = localeLoaders[language];
  if (!Rec.has(localeLoaders, language) || !loader) return enUS;
  const pending = pendingLocales.get(language);
  if (pending) return yield* pending;
  const shared = yield* Effect.cached(
    loader.pipe(
      Effect.uninterruptible,
      Effect.tap((locale) =>
        Effect.sync(() => {
          loadedLocales.set(language, locale);
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          pendingLocales.delete(language);
        }),
      ),
    ),
  );
  pendingLocales.set(language, shared);
  return yield* shared;
});
