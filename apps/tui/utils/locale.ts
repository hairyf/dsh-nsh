export function localized(lang: string, en: string, zh: string) {
  return lang.startsWith("zh") ? zh : en;
}
