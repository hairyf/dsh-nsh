// DS Bot e818174f1 mobile/src/screens/chat/settled.ts (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH: shared locale and wire types.
import type { RelayReplyData, SettledQuestionData } from "../../shared/api";
import { failureReasonText, getLang, setLang, t } from "../../notice/i18n.ts";

// mobile/src/team/live-activity.ts: scope language to the synchronous projection.
export function withLocale<T>(locale: 'zh' | 'en', fn: () => T): T {
  const prev = getLang()
  if (prev === locale) return fn()
  setLang(locale)
  try {
    return fn()
  } finally {
    setLang(prev)
  }
}

export const stripLongNote = (text: string) => text.replace(/^\[A long message: \d+ characters\.[^\]\n]*\]\r?\n/, '')

export function settledQuestionPicks(
  question: SettledQuestionData | undefined,
  answer: { selected?: string[]; custom?: string } | undefined,
): { label: string; letter: string }[] {
  const options = (question?.options ?? []).map(opt => (typeof opt === 'string' ? opt : opt.label))
  const selected = Array.isArray(answer?.selected) ? answer.selected : []
  const custom = typeof answer?.custom === 'string' ? answer.custom.trim() : ''
  return [
    ...selected.map((label, j) => {
      const idx = options.indexOf(label)
      return { label, letter: String.fromCharCode(65 + (idx >= 0 ? idx : j)) }
    }),
    ...(custom !== '' ? [{ label: custom, letter: String.fromCharCode(65 + options.length) }] : []),
  ]
}

export function handoffTitleOf(reason?: string): string {
  switch (reason) {
    case 'sign-in': return t('Sign-in needed')
    case 'verification': return t('Verification needed')
    case 'confirmation': return t('Confirmation needed')
    default: return t('Your turn in the browser')
  }
}

export function roundEventText(name: string, event: string | undefined, text?: string, code?: string, status?: number): string | undefined {
  if (event === undefined) return undefined
  const map: Record<string, () => string> = {
    failed: () => {
      const reason = failureReasonText(text, code, status)
      return reason ? t('{name} could not answer: {reason}', { name, reason }) : t('{name} could not answer', { name })
    },
    lookup: () => (text ? t('{name} looked up its own chat for “{text}”', { name, text }) : t('{name} looked up its own chat', { name })),
    missed: () => t("{name} didn't answer in time", { name }),
    'admin-passed': () => t('{name} did not answer or delegate to anyone. The user can address a member with @Name.', { name }),
    resumed: () => t('{name} was cut off by a restart and picked its work back up', { name }),
    cut: () => t('{name} was cut off by a restart again and stopped', { name }),
    approval: () => t('{name} paused for your approval', { name }),
    working: () => t('{name} started on it', { name }),
    folder: () => text ?? '',
    stopped: () => t("You stopped {name}'s work", { name }),
    done: () => t('{name} finished its work', { name }),
    schedule: () => text ?? '',
  }
  return Object.hasOwn(map, event) ? map[event]() : undefined
}

export function relayReplyText(reply?: RelayReplyData): string | undefined {
  if (reply == null) return undefined
  const kind = reply.kind ?? reply.event
  const name = reply.name ?? t('a Bot')
  if (kind === 'paused') {
    const joiner = t(' and ')
    return reply.idle
      ? t('{names} went back and forth {count} times without progress and paused. Write here to go on', { count: reply.count ?? 0, names: [name, ...(reply.names ?? [])].join(joiner) })
      : t('Paused after {count} Bot relays. Waiting: {names}', { count: reply.count ?? 0, names: (reply.names ?? []).join(joiner) })
  }
  return roundEventText(name, kind, reply.text, reply.code, reply.status)
}

// DS Bot shared/assistant-text.js
// A model can leak the closing tags of its DSML tool-call format into visible text.
// Some providers escape the format name with fullwidth bars (`</｜｜DSML｜｜ invoke>`),
// so both that spelling and the plain `</DSML invoke>` one are matched.
const DSML_NAME = '(?:\\uFF5C\\uFF5C)?DSML(?:\\uFF5C\\uFF5C)?'
const DSML_CLOSING_TAG = new RegExp(`<\\/\\s*${DSML_NAME}\\s+(?:invoke|calls)\\s*>`, 'i')
const DSML_EDGE_TOP = new RegExp(`^(?:[ \\t]*<\\/\\s*${DSML_NAME}\\s+(?:invoke|calls)\\s*>[ \\t]*(?:\\r?\\n|$))+`, 'i')
const DSML_EDGE_END = new RegExp(`(?:\\r?\\n[ \\t]*<\\/\\s*${DSML_NAME}\\s+(?:invoke|calls)\\s*>[ \\t]*)+$`, 'i')
const DSML_TAG_LINE = new RegExp(`\\r?\\n[ \\t]*<\\/\\s*${DSML_NAME}\\s+(?:invoke|calls)\\s*>[ \\t]*(?=\\r?\\n)`, 'gi')
const DSML_TAG_INLINE = new RegExp(`[ \\t]*<\\/\\s*${DSML_NAME}\\s+(?:invoke|calls)\\s*>[ \\t]*`, 'gi')

export const stripToolCallTags = (text: string) => {
  const value = String(text ?? '')
  if (!DSML_CLOSING_TAG.test(value)) return value
  return value
    .replace(DSML_EDGE_TOP, '')
    .replace(DSML_EDGE_END, '')
    .replace(DSML_TAG_LINE, '')
    .replace(DSML_TAG_INLINE, (match, offset, whole) => {
      const before = offset > 0 ? whole[offset - 1] : ''
      const after = whole[offset + match.length] ?? ''
      return before && after && !/\s/.test(before) && !/\s/.test(after) ? ' ' : ''
    })
}
