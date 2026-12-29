// DeepSeek Harness a27af8b272, copyright 2026 DeepSeek, MIT.
// client-ui-voice-input/guidance.ts + PreparationCard.tsx: keep Host derivations independent of the NSH view.
import type { SpeechCatalog } from './contracts'
import type { settingsCopy } from './settings-copy'
type SpeechProviderView = SpeechCatalog['providers'][number]
type SpeechPreparationState = SpeechProviderView['preparation']
type Translate = ReturnType<typeof settingsCopy>

// speech/catalog is the Host's executable recognizer registry. A chat model
// accepting audio (or a matching display name) is not a transcription route.
export function speechCatalog(value: SpeechCatalog): SpeechCatalog | undefined {
  if (
    !Array.isArray(value?.providers) ||
    !["explicit", "auto"].includes(value.selection?.mode) ||
    typeof value.selection.providerId !== "string" ||
    typeof value.selection.language !== "string"
  )
    return;
  const ids = new Set<string>();
  for (const provider of value.providers) {
    if (
      typeof provider?.id !== "string" ||
      !provider.id.trim() ||
      provider.id === "auto" ||
      ids.has(provider.id) ||
      typeof provider.name !== "string" ||
      !provider.name.trim() ||
      !["cloud", "host-local"].includes(provider.location) ||
      !Array.isArray(provider.languages) ||
      !provider.languages.includes("auto") ||
      !provider.languages.every((code) => typeof code === "string" && !!code.trim()) ||
      typeof provider.preparation?.phase !== "string"
    )
      return;
    ids.add(provider.id);
  }
  return value;
}

// Only the official bundle's registered cloud route owns the DeepSeek account UI.
export function deepSeekCloud(provider: SpeechProviderView) {
  return provider.location === "cloud" && provider.id === "deepseek-asr";
}

export function recognitionConfigured(catalog: SpeechCatalog | undefined) {
  if (!catalog) return undefined;
  const provider = selectedProvider(catalog);
  // The Host preserves an explicit preference while its recognizer is unregistered.
  if (!provider) return undefined;
  if (canRecord(provider)) return true;
  const { phase, reason, download } = provider.preparation;
  if (
    ["unprepared", "cancelled", "downloading"].includes(phase) ||
    (phase === "unavailable" && reason === "sign-in-required") ||
    (phase === "failed" && download)
  )
    return false;
  // A temporary outage or a check in progress doesn't establish missing configuration.
  return undefined;
}
/**
 * Find the provider the saved selection resolves to.
 * @param catalog - latest Host catalog.
 * @returns the provider a recording started now would use.
 */
export function selectedProvider(catalog: SpeechCatalog | null): SpeechProviderView | undefined {
  return catalog?.providers.find(provider => provider.id === catalog.selection.providerId)
}

/**
 * Decide whether the microphone records on click.
 * @param provider - one provider view.
 * @returns whether a recording can start without preparation.
 */
export function canRecord(provider: SpeechProviderView | undefined): boolean {
  const phase = provider?.preparation.phase
  return phase === 'ready' || phase === 'standby' || phase === 'waking'
}

/**
 * Name a provider together with where it processes audio.
 * @param provider - one provider view.
 * @param t - voice-input translator.
 * @returns the localized option label.
 */
export function providerLabel(provider: SpeechProviderView, t: Translate): string {
  return t(provider.location === 'cloud' ? 'providerCloud' : 'providerLocal', { name: provider.name })
}

/**
 * List every language some provider recognizes, so the preference survives switching providers.
 * @param catalog - latest Host catalog.
 * @param order - preferred menu order; codes outside it follow in provider order.
 * @returns distinct language codes in menu order.
 */
export function offeredLanguages(catalog: SpeechCatalog | null, order: readonly string[]): string[] {
  const listed = new Set(catalog?.providers.flatMap(provider => provider.languages))
  return [...order.filter(code => listed.has(code)), ...[...listed].filter(code => !order.includes(code))]
}
function byteText(state: SpeechPreparationState, t: Translate): string {
  return state.totalBytes === undefined ? t('downloadUnknown', { completed: ((state.completedBytes ?? 0) / 1_000_000).toFixed(1) })
    : t('downloadBytes', { completed: ((state.completedBytes ?? 0) / 1_000_000).toFixed(1),
      total: (state.totalBytes / 1_000_000).toFixed(1), percent: String(Math.floor((state.completedBytes ?? 0) / state.totalBytes * 100)) })
}
export function preparationCard(
  provider: SpeechProviderView,
  connected: boolean,
  source: string,
  now: number,
  t: Translate,
) {
  const state = provider.preparation;
  const sources = provider.downloadSources ?? [];
  const [firstSource = ""] = sources;
  const selectedSource = sources.includes(source)
    ? source
    : sources.length === 1
      ? firstSource
      : "";
  const canPrepare = ["unprepared", "cancelled", "failed"].includes(state.phase);
  const current = state.steps?.find(
    (step) => step.status === "running" || step.status === "failed" || step.status === "cancelled",
  );
  const preparing = ["checking", "downloading", "loading", "waking", "cancelling"].includes(
    state.phase,
  );
  const requiresLogin =
    state.phase === "unavailable" && state.reason === "sign-in-required" && deepSeekCloud(provider);
  const startedAt = current?.startedAt ?? ("startedAt" in state ? state.startedAt : undefined);
  const metric =
    state.phase === "downloading"
      ? byteText(state, t)
      : preparing && startedAt !== undefined
        ? t("elapsed", { seconds: String(Math.max(0, Math.floor((now - startedAt) / 1000))) })
        : "";
  const summary = !connected
    ? t("reconnecting")
    : preparing && current
      ? t(`step.${current.kind}`, { name: provider.name })
      : state.phase === "downloading"
        ? t("short.downloading")
        : state.phase === "failed"
          ? t("short.failed")
          : state.phase === "ready" && provider.location === "cloud"
            ? t("cloudReady")
            : requiresLogin
              ? t("unavailable.sign-in-required")
              : state.phase === "unavailable" && state.reason === "sign-in-required"
                ? t("providerSignIn", { name: provider.name })
                : state.phase === "unavailable" ||
                    (!preparing && !canPrepare && !canRecord(provider))
                  ? t("deviceUnavailable")
                  : t(`preparation.${state.phase}`, { name: provider.name });
  return {
    sources,
    selectedSource,
    canPrepare,
    preparing,
    requiresLogin,
    startedAt,
    summary,
    metric,
  };
}
export function providerPatch(catalog: SpeechCatalog | undefined, providerId: string) {
  // DSH reports "auto" for an unsupported saved hint but still validates the old
  // hint on writes. With automatic detection as the sole option, save both together.
  const autoOnly =
    catalog?.providers.length && catalog.providers.every((provider) => provider.languages.length === 1);
  return autoOnly ? { providerId, language: "auto" } : { providerId };
}

export function voicePreparation(catalog: SpeechCatalog | null, props: { t: Translate }) {
  const selected = selectedProvider(catalog);
  // The Windows ARM64 Host omits SenseVoice even with the official bundle enabled.
  const officialOrder =
    catalog?.providers.length === 2 &&
    catalog.providers.some(deepSeekCloud) &&
    catalog.providers.some(
      (provider) => provider.id === "sensevoice-local" && provider.location === "host-local",
    );
  const cloudBilled =
    (selected && deepSeekCloud(selected)) ||
    (catalog?.selection.mode === "auto" && officialOrder);
  // Key order is the menu order: automatic detection, the UI languages, then the remaining recognition languages.
  const languageNames: Readonly<Record<string, string>> = {
    auto: props.t('auto'), zh: props.t('zh'), en: props.t('en'), ja: props.t('ja'), es: props.t('es'), fr: props.t('fr'), de: props.t('de'), ru: props.t('ru'), pt: props.t('pt'), yue: props.t('yue'), ko: props.t('ko'),
  }
  const language = catalog?.selection.language
  const languages = offeredLanguages(catalog, Object.keys(languageNames))
  const fallback = selected !== undefined && language !== undefined && !selected.languages.includes(language)
  // An explicit choice shows only its provider; Automatic lists cloud providers before Host-local ones.
  const cards =
    catalog === null
      ? []
      : catalog.selection.mode === "explicit"
        ? catalog.providers.filter((provider) => provider.id === catalog.selection.providerId)
        : [...catalog.providers].sort(
            (a, b) => Number(a.location !== "cloud") - Number(b.location !== "cloud"),
          );
  return {
    selected,
    cloudBilled,
    officialOrder,
    cards,
    fallback,
    options: languages.map((code) => ({ value: code, title: languageNames[code] ?? code })),
  };
}
// client-ui-read-aloud/ReadAloudSettings.tsx
/** Display names of the voices this Client knows; another id is shown as written. */
const VOICE_NAMES: ReadonlyMap<string, string> = new Map<string, string>([['stella', 'voice.stella'], ['tide', 'voice.tide']])
export function voiceOptions(voices: string[], t: Translate) {
  return voices.map(voice => {
              const name = VOICE_NAMES.get(voice)
              return {value:voice,title:name === undefined ? voice : t(name)}
  })
}
