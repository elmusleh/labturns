/**
 * Internationalisation (i18n) foundation for LabTurns.
 * Expand SUPPORTED_LOCALES as translations are added (e.g. German "de", Arabic "ar").
 */
export const LOCALE_COOKIE = "labturns_locale";

export const SUPPORTED_LOCALES = [
  { code: "en", short: "EN", label: "English", nativeLabel: "English" },
] as const;

export type LocaleCode = (typeof SUPPORTED_LOCALES)[number]["code"];

export const DEFAULT_LOCALE: LocaleCode = "en";

export function parseLocale(raw: string | null | undefined): LocaleCode {
  const norm = (raw ?? "").trim().toLowerCase();
  const match = SUPPORTED_LOCALES.find((l) => l.code === norm);
  return match ? match.code : DEFAULT_LOCALE;
}
