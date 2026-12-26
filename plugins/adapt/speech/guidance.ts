// DeepSeek Harness a27af8b272, copyright 2026 DeepSeek, MIT.
// client-ui-voice-input/guidance.ts + PreparationCard.tsx: keep Host derivations independent of the NSH view.
import type { SpeechCatalog } from './contracts'
import type { settingsCopy } from './settings-copy'
type SpeechProviderView = SpeechCatalog['providers'][number]
type SpeechPreparationState = SpeechProviderView['preparation']
type Translate = ReturnType<typeof settingsCopy>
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
function preparationTone(state: SpeechPreparationState) {
  if (state.phase === 'ready' || state.phase === 'standby') return 'done'
  if (state.phase === 'failed') return 'error'
  if (state.phase === 'unprepared' || state.phase === 'cancelled' || state.phase === 'unavailable') return 'idle'
  return 'ongoing'
}
function byteText(state: SpeechPreparationState, t: Translate): string {
  return state.totalBytes === undefined ? t('downloadUnknown', { completed: ((state.completedBytes ?? 0) / 1_000_000).toFixed(1) })
    : t('downloadBytes', { completed: ((state.completedBytes ?? 0) / 1_000_000).toFixed(1),
      total: (state.totalBytes / 1_000_000).toFixed(1), percent: String(Math.floor((state.completedBytes ?? 0) / state.totalBytes * 100)) })
}
export function preparationCard(provider: SpeechProviderView, connected: boolean, source: string, now: number, t: Translate) {
  const state = provider.preparation
  const sources = provider.downloadSources ?? []
  const [firstSource = ''] = sources
  const selectedSource = sources.includes(source) ? source : sources.length === 1 ? firstSource : ''
  const canPrepare = ['unprepared', 'cancelled', 'failed'].includes(state.phase)
  const current = state.steps?.find(step => step.status === 'running' || step.status === 'failed' || step.status === 'cancelled')
  const preparing = preparationTone(state) === 'ongoing'
  const startedAt = current?.startedAt ?? ('startedAt' in state ? state.startedAt : undefined)
  const metric = state.phase === 'downloading' ? byteText(state, t)
    : preparing && startedAt !== undefined ? t('elapsed', { seconds: String(Math.max(0, Math.floor((now - startedAt) / 1000))) }) : ''
  const summary = !connected ? t('reconnecting') : preparing && current ? t(`step.${current.kind}`, { name: provider.name })
    : state.phase === 'downloading' ? t('short.downloading')
      : state.phase === 'failed' ? t('short.failed')
        : state.phase === 'ready' && provider.location === 'cloud' ? t('cloudReady')
          : state.phase === 'unavailable' ? t(`unavailable.${state.reason}`)
            : t(`preparation.${state.phase}`, { name: provider.name })
  return {sources, selectedSource, canPrepare, preparing, startedAt, summary, metric}
}
export function voicePreparation(catalog: SpeechCatalog | null, props: {t: Translate}) {
  const selected = selectedProvider(catalog)
  const cloud = catalog?.providers.find(provider => provider.location === 'cloud')
  // Automatic can pick the cloud provider, so its cost and guide show with Automatic as with an explicit cloud choice.
  const cloudBilled = cloud !== undefined && (catalog?.selection.mode === 'auto' || selected?.location === 'cloud')
  // Key order is the menu order: automatic detection, the UI languages, then the remaining recognition languages.
  const languageNames: Readonly<Record<string, string>> = {
    auto: props.t('auto'), zh: props.t('zh'), en: props.t('en'), ja: props.t('ja'), es: props.t('es'), fr: props.t('fr'), de: props.t('de'), ru: props.t('ru'), pt: props.t('pt'), yue: props.t('yue'), ko: props.t('ko'),
  }
  const language = catalog?.selection.language
  const languages = offeredLanguages(catalog, Object.keys(languageNames))
  const fallback = selected !== undefined && language !== undefined && !selected.languages.includes(language)
  // An explicit choice shows only its provider; Automatic lists cloud providers before Host-local ones.
  const cards = catalog === null ? []
    : catalog.selection.mode === 'explicit' ? catalog.providers.filter(provider => provider.id === catalog.selection.providerId)
      : [...catalog.providers].sort((a, b) => Number(a.location !== 'cloud') - Number(b.location !== 'cloud'))
  return {selected, cloudBilled, cards, fallback, options: languages.map(code => ({value:code, title:languageNames[code] ?? code}))}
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
