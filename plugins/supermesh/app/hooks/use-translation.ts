import { readPluginContext } from "../config/context";
import { dicts, type DshSupermeshKey, type T } from "../locale";

export function createTranslator(isZh: () => boolean): T {
  return (key: DshSupermeshKey, params?: Record<string, string | number>): string => {
    const lang = isZh() ? dicts.zh : dicts.en;
    const raw = (lang as Record<string, string>)[key] ?? (dicts.zh as Record<string, string>)[key] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (_m, k) => (params[k] !== undefined ? String(params[k]) : `{${k}}`));
  };
}

export function useTranslation(): { t: T } {
  return { t: readPluginContext().t };
}
