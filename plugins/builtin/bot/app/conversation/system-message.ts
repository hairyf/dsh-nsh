// Adapted from DS Bot e818174f1 src/client/turn-error.js (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH: settled room failures only.
import type { Message } from "../../shared/api.ts";
import { cardFailureReasonText, isAuthLikeFailure, knownFailure, t } from "../../notice/i18n.ts";

const INPUT_CONTENT_BLOCKED = 'INPUT_CONTENT_BLOCKED'
const REQUEST_TOO_LARGE = 'REQUEST_TOO_LARGE'
const TOOL_HISTORY_INVALID = 'TOOL_HISTORY_INVALID'

// The sentence for one failure. `status` is the HTTP status, when the host has it.
export function failureText(code: string | undefined, { name, provider, status }: { name: string; provider: string; status?: number }) {
  switch (code) {
    case 'MISSING_CREDENTIAL': return t("{name}'s model has no API key yet.", { name })
    case 'INVALID_CREDENTIAL': return t('This API key is not in the right format.')
    case 'AUTH': return status === undefined
      ? t('{provider} did not accept the current API key.', { provider })
      : t('{provider} did not accept the current API key ({status}).', { provider, status })
    case 'CONTENT_POLICY': return status === undefined
      ? t('{provider} blocked this request with its content filter. The API key is not the problem; edit the input or start a new chat.', { provider })
      : t('{provider} blocked this request with its content filter ({status}). The API key is not the problem; edit the input or start a new chat.', { provider, status })
    case 'CONTENT_REFUSED': return status === undefined
      ? t('{provider} refused this request under its content safety policy. Edit the input or start a new chat.', { provider })
      : t('{provider} refused this request under its content safety policy ({status}). Edit the input or start a new chat.', { provider, status })
    case INPUT_CONTENT_BLOCKED: return t('The model service blocked this input.')
    case 'QUOTA': return status === undefined
      ? t('{provider} is out of balance or quota.', { provider })
      : t('{provider} is out of balance or quota ({status}).', { provider, status })
    case 'ACCOUNT_QUOTA': return t('The DeepSeek account balance is too low.')
    case 'ACCOUNT_SIGN_IN_REQUIRED':
    case 'ACCOUNT_SIGNED_OUT':
    case 'ACCOUNT_TOKEN_INVALID': return t('The DeepSeek account sign-in has expired.')
    case 'TRANSPORT':
    case 'TIMEOUT': return t('Could not reach the model service.')
    case 'RATE_LIMIT': return status === undefined
      ? t('Too many requests. Wait a moment, then try again.')
      : t('Too many requests ({status}). Wait a moment, then try again.', { status })
    case 'SERVER': return status === undefined
      ? t('The model service failed.')
      : t('{provider} failed ({status}).', { provider, status })
    case 'INVALID_REQUEST':
    case 'BAD_REQUEST': return status === undefined
      ? t('The model service refused the request.')
      : t('{provider} refused this request ({status}).', { provider, status })
    case 'INTERRUPTED': return t('DeepSeek Harness stopped before this turn finished.')
    case 'CONTEXT_WINDOW_EXCEEDED': return t('This conversation no longer fits in the context window. Start a new part to continue.')
    case 'IMAGE_REQUEST_TOO_LARGE': return t('Image too large for {provider}. Send a smaller image or switch models.', { provider })
    case REQUEST_TOO_LARGE: return status === undefined
      ? t('This request is too large for {provider}. Start a new part or send less content.', { provider })
      : t('{provider} rejected this request because it is too large ({status}). Start a new part or send less content.', { provider, status })
    case TOOL_HISTORY_INVALID: return t('This conversation has an incomplete tool call in its history. Start a new part to continue.')
    case 'INVALID_REPLAY_STATE': return t('The conversation history could not be replayed. Start a new part to continue.')
    case 'UNKNOWN_MODEL': return t('This model is unavailable or not found. Pick another model.')
    case 'MODEL_UNSUPPORTED': return t('This model is not supported by {provider}. Pick another model.', { provider })
    case 'UNSUPPORTED_CONTENT': return t('This model does not support part of this message (such as an image or attachment).')
    case 'UNSUPPORTED_OPTION': return t('This model does not support one of the current request settings.')
    case 'UNSUPPORTED_REASONING_EFFORT': return t('This model does not support the chosen thinking level.')
    case 'EMPTY_RESPONSE': return t('The model returned an empty reply. Try again.')
    case 'STREAM_CLOSED': return t('The connection closed before the model finished. Try again.')
    case 'INVALID_TOOL_ARGUMENTS':
    case 'MALFORMED_RESPONSE': return t('The model returned an unreadable reply. Try again.')
    case 'INVALID_CONFIG': return t('The model configuration is invalid. Check model settings or pick another model.')
    case 'CLIENT_UPGRADE_REQUIRED': return t('DS Bot needs to be updated to use this model service.')
    case 'LOCAL_AGENT_MISSING': return t('The local agent is not available. Check its installation or pick another model.')
    case 'LOCAL_AGENT_SIGNIN': return t('The local agent needs a sign-in before it can run.')
    case 'LOCAL_AGENT_QUOTA': return t('The local agent is out of quota.')
    case 'LOCAL_AGENT_BUSY': return t('The local agent is busy right now. Wait a moment, then try again.')
    case 'LOCAL_AGENT_EXIT': return t('The local agent closed unexpectedly. Try again.')
    case 'LOCAL_AGENT_ERROR': return t('The local agent ran into an error.')
    case 'LOCAL_AGENT_MODEL': return t('The local agent could not switch to that model. Pick another model.')
    case 'LOCAL_AGENT_MODE': return t('The local agent could not switch to the selected permission mode.')
    case 'MODEL_SWITCH_COMPACTION_FAILED': return t("The conversation could not be compacted for this model. Try again or choose another model.")
    case 'TURN_PAUSED_LOOP': return t('{name} paused because tool calls kept failing or repeating. Reply with guidance or click Continue.', { name })
    case 'TURN_PAUSED_SWITCH_LIMIT': return t('{name} paused after switching conversation parts several times without stopping. Reply with guidance or click Continue.', { name })
    default: return knownFailure(code) ?? t('This turn failed.')
  }
}

function groupFailureHint(code?: string) {
  switch (code) {
    case 'MISSING_CREDENTIAL':
    case 'INVALID_CREDENTIAL':
    case 'AUTH': return t('Check its model API key in Settings.')
    case 'ACCOUNT_SIGN_IN_REQUIRED':
    case 'ACCOUNT_SIGNED_OUT':
    case 'ACCOUNT_TOKEN_INVALID': return t('Sign in to the DeepSeek account again.')
    case 'QUOTA':
    case 'ACCOUNT_QUOTA':
    case 'LOCAL_AGENT_QUOTA': return t('Top up the account or switch its model.')
    case 'CONTEXT_WINDOW_EXCEEDED': return t('Switch to a larger-context model or start a new part.')
    case 'IMAGE_REQUEST_TOO_LARGE':
    case 'REQUEST_TOO_LARGE': return t('Send less content or switch its model.')
    case 'TOOL_HISTORY_INVALID':
    case 'INVALID_REPLAY_STATE': return t('Start a new part for this Bot to continue.')
    case 'INPUT_CONTENT_BLOCKED':
    case 'CONTENT_POLICY':
    case 'CONTENT_REFUSED': return t('Edit the input or start a clean part.')
    case 'UNKNOWN_MODEL':
    case 'MODEL_UNSUPPORTED':
    case 'NO_ADAPTER':
    case 'UNSUPPORTED_CONTENT':
    case 'UNSUPPORTED_OPTION':
    case 'UNSUPPORTED_REASONING_EFFORT':
    case 'INVALID_CONFIG':
    case 'LOCAL_AGENT_MODEL': return t('Switch its model in Bot settings.')
    case 'RATE_LIMIT':
    case 'LOCAL_AGENT_BUSY': return t('Wait a moment, then ask it to go on.')
    case 'TIMEOUT':
    case 'TRANSPORT':
    case 'SERVER':
    case 'STREAM_CLOSED':
    case 'EMPTY_RESPONSE':
    case 'INVALID_TOOL_ARGUMENTS':
    case 'MALFORMED_RESPONSE':
    case 'INTERRUPTED':
    case 'LOCAL_AGENT_EXIT':
    case 'LOCAL_AGENT_ERROR': return t('Ask it to go on, or switch its model.')
    case 'LOCAL_AGENT_MISSING':
    case 'LOCAL_AGENT_SIGNIN':
    case 'LOCAL_AGENT_MODE': return t('Check its local agent settings or switch its model.')
    case 'CLIENT_UPGRADE_REQUIRED': return t('Update DS Bot to use this model service.')
    default: return t('Switch its model or ask it to go on.')
  }
}

// turn-error.js failureFacts: localized labels for the card; stable English names
// for the clipboard. Never include auth messages in either representation.
export type FailureFact = [name: string, label: string, value: string]
export function failureFacts({ code, status, requestId, text }: Message): FailureFact[] {
  const facts: FailureFact[] = []
  if (code) facts.push(['Code', t('Code'), code])
  if (status != null) facts.push(['HTTP status', t('HTTP status'), String(status)])
  if (requestId) facts.push(['Request ID', t('Request ID'), requestId])
  if (!isAuthLikeFailure(code, status) && text) facts.push(['Message', t('Provider message'), text])
  return facts
}

export function failureReport(facts: FailureFact[]) {
  return facts.map(([name, , value]) => `${name}: ${value}`).join('\n')
}

export type SystemMessage =
  | { kind: 'clock' | 'schedule'; text: string }
  | { kind: 'failure' | 'group-failure'; text: string; detail: string; facts: FailureFact[] }

// host/mobile.js roomItems emits event:schedule, parts.js emits role:schedule.
// Both have already parsed the JSON framing; use the desktop cells.js / GroupEvent
// limit rather than treating the (potentially very long) prompt as chat text.
export function systemMessage(item: Message): SystemMessage | undefined {
  const reply = item.kind === 'relay' ? item.reply : undefined
  const event = reply ? reply.kind ?? reply.event : item.kind === 'event' ? item.event ?? item.role : undefined
  const data = reply ? { ...reply, kind: 'event' } : item
  if (event === 'schedule') {
    const prompt = data.text ?? ''
    if (/^\[SCHEDULE CHANGE\](?:\r?\n|$)/.test(prompt.trimStart())) return { kind: 'schedule', text: '' }
    const text = prompt.slice(0, 80).replace(/\s+/g, ' ').trim()
    return { kind: 'schedule', text: text ? t('Scheduled task: {text}', { text }) : t('Routine started') }
  }
  if (item.kind !== 'turn-error' && event !== 'failed') return
  const { code, status, text: message } = data
  const facts = failureFacts(data)
  const detail = cardFailureReasonText(message, code, status)
  if (item.kind === 'turn-error') {
    const text = failureText(code, { name: item.name ?? t('This Bot'), provider: t('The model service'), status })
    return { kind: 'failure', text, detail: detail !== text ? detail : '', facts }
  }
  // diagnostics.js failureLabelWithStatus, turn-error.js GroupFailureEvent.
  const reason = failureLabelWithStatus(code, status, detail);
  const text = t("{name} stopped: {reason}. {hint}", {
    name: data.name ?? t("a Bot"),
    reason,
    hint: groupFailureHint(code),
  });
  return { kind: "group-failure", text, detail: detail !== reason ? detail : "", facts };
}

export function failureLabelWithStatus(code?: string, status?: number, detail = "") {
  const base =
    knownFailure(isAuthLikeFailure(code, status) ? "AUTH" : code) ??
    (detail || code || t("Unknown error"));
  return status == null || base.includes(`(${status})`) ? base : `${base} (${status})`;
}
