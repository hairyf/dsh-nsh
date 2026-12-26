// DSH Go 9a2c6fe1f app/lib/notify/chat_alerts.dart: AlertKind, alertTitle,
// TurnOutcome, snippet and approvalText translated against NSH projections.
import { en, zh } from './copy';

export type AlertKind = 'done' | 'failed' | 'stopped' | 'approval' | 'question';
export function publicText(kind: AlertKind, chinese: boolean) {
  const l = chinese ? zh : en;
  return {done:l.stateAlertPublicDone, failed:l.stateAlertPublicFailed, stopped:l.stateAlertPublicStopped,
    approval:l.stateAlertPublicApproval, question:l.stateAlertPublicQuestion}[kind];
}

// Redact before truncating; do not expose request arguments in system notifications.
function masked(text: string) {
  return text.replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g,'••••••')
    .replace(/(\w+:\/\/[^\s:@/]+:)[^\s@/]+@/g,'$1••••••@')
    .replace(/(?:sk-|AIza|ghp_|github_pat_|glpat-|npm_|hf_|AKIA|ASIA|LTAI|AKID|xoxb-|[sr]k_(?:live|test)_|whsec_|eyJ)[\w.=-]{8,}/g, value=>value.slice(0,8)+'••••••');
}
export function alertTitle(title: string | undefined, chinese: boolean) {
  return masked(title ?? '').trim() || (chinese ? zh : en).commonUntitledChat;
}
export function snippet(text?: string, max = 120) {
  const flat = masked(text ?? '').replace(/```[a-zA-Z0-9_-]*/g,' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm,'').replace(/\*\*|__|`/g,'').replace(/\s+/g,' ').trim();
  const chars = Array.from(flat);
  return chars.length > max ? chars.slice(0,max).join('').trimEnd()+'…' : flat;
}
export function turnOutcome(reason: string, chinese: boolean, reply?: string, code?: string): {kind:AlertKind;text:string;fullText?:string} {
  const l = chinese ? zh : en;
  const completed = (max:number) => snippet(reply,max) ? l.stateAlertCompletedReply.replace('{reply}',()=>snippet(reply,max)) : undefined;
  switch (reason) {
    case 'completed': return {kind:'done',text:completed(120) ?? l.stateAlertTurnDone,fullText:completed(360)};
    case 'max-tokens': return {kind:'done',text:l.stateAlertOutputLimit};
    case 'aborted': return {kind:'stopped',text:l.commonStopped};
    case 'blocked': return {kind:'failed',text:l.stateAlertTurnBlocked};
    case 'interrupted': return {kind:'failed',text:l.stateAlertEngineRestarted};
    default: return {kind:'failed',text:code==='MISSING_CREDENTIAL'?l.stateAlertMissingKey:l.stateAlertTurnFailed};
  }
}
export function approvalText(tool:string, reason:string, chinese:boolean) {
  const l = chinese ? zh : en;
  const verbs = new Map([['bash',l.stateRunCommand],['pwsh',l.stateRunCommand],['write',l.stateWriteFile],
    ['edit',l.stateEditFile],['str_replace_editor',l.stateEditFile],['web_fetch',l.stateOpenPage],['web_search',l.stateWebSearch]]);
  const action = verbs.get(tool) ?? l.stateAlertUseTool.replace('{name}',()=>snippet(tool));
  const detail = snippet(reason,90);
  return (detail ? l.stateAlertApprovalReason : l.stateAlertApprovalAction).replace('{action}',()=>action).replace('{reason}',()=>detail);
}
