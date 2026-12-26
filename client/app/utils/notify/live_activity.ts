// DSH Go 9a2c6fe1f app/lib/notify/live_activity.dart: liveActivityOf and
// learnLiveTitles. Target keys are session ids within one device-scoped reducer.
// This computes content only. It does not claim ActivityKit / live update delivery.
import { en, zh } from './copy';
import { alertTitle } from './chat_alerts';

type Target = {target:string; title?:string};
export type Run = Target & {since?:number;subagent?:boolean};
export type Pending = {target:string;question:boolean;eventId?:string;approvable?:boolean;detail?:string};
export type Mood = 'notification'|'attention'|'error'|'working'|'juggling'|'sweeping'|'thinking'|'idle';
export function learnLiveTitles(titles:Map<string,string>, runs:Run[], focus?:Target, max=32) {
  for (const {target,title} of focus ? [...runs,focus] : runs) {
    if (!title?.trim()) continue;
    titles.delete(target);
    titles.set(target,title);
  }
  while (titles.size > Math.max(max,0)) titles.delete(titles.keys().next().value!);
}
export function liveActivityOf(p:{mood:Mood;target?:string;foreground:boolean;runs:Run[];pending:Pending[];
  focus?:Target;titles?:Map<string,string>;chinese:boolean;showDone?:boolean;showFailed?:boolean}) {
  const {runs,pending,mood,focus}=p, l=p.chinese ? zh : en;
  const roots=new Set(runs.map(run=>run.target));
  const fallback=p.target ?? runs[0]?.target;
  if (!fallback) return null;
  function make(kind:'waiting'|'running'|'done'|'failed', target:string, line:string, chip:string, focusChip:string, publicText:string, request?:Pending) {
    const relevant=runs.filter(r=>r.target===target);
    const start=Math.min(...relevant.map(r=>r.since ?? Infinity));
    const title=(focus?.target===target && focus.title?.trim() ? focus.title : relevant.find(r=>r.title?.trim())?.title) ?? p.titles?.get(target);
    const active=kind==='running'||kind==='waiting';
    const more=kind==='waiting' ? Math.max(pending.length-1,new Set([...roots,...pending.map(item=>item.target)]).size-1)
      : roots.size-(kind==='running'?1:0);
    const count=p.chinese ? l.liveRunsCount.replace('{count}',String(roots.size)) : `${roots.size} chats running`;
    const requestId=request?.approvable&&!request.question ? request.eventId : undefined;
    return {kind,target,title:alertTitle(title,p.chinese),text:active&&roots.size>1 ? `${line} · ${count}`:line,chip,focusChip,
      publicText,mood,sinceMs:active&&Number.isFinite(start)?start:undefined,eventId:request?.eventId,requestId,
      approveLabel:requestId?l.liveApprove:undefined,declineLabel:requestId?l.liveDecline:undefined,
      hasActiveRuns:roots.size>0,badgeCount:Math.min(99,Math.max(0,more))};
  }
  if (mood==='notification') {
    const item=pending.find(it=>it.target===fallback) ?? pending[0];
    const question=item?.question;
    return make('waiting',item?.target ?? fallback,item?.detail || (question?l.commonWaitingAnswer:l.commonWaitingApproval),
      question?l.liveChipQuestion:l.liveChipApproval,question?l.liveFocusChipQuestion:l.liveFocusChipApproval,l.livePublicWaiting,item);
  }
  if (!p.foreground && mood==='attention' && p.showDone!==false) return make('done',fallback,l.statePetDone,l.liveChipDone,l.liveFocusChipDone,l.livePublicDone);
  if (!p.foreground && mood==='error' && p.showFailed!==false) return make('failed',fallback,l.statePetFailed,l.liveChipFailed,l.liveFocusChipFailed,l.livePublicFailed);
  if (!roots.size) return null;
  const latest=runs.filter(r=>!r.subagent).sort((a,b)=>(b.since??0)-(a.since??0))[0];
  const target=roots.has(fallback)?fallback:latest?.target ?? runs[0].target;
  const stage=mood==='working'?'Working':mood==='juggling'?'Juggling':mood==='sweeping'?'Sweeping':'Thinking';
  return make('running',target,l[`live${stage}`],l[`liveChip${stage}`],l[`liveFocusChip${stage}`],l.livePublicRunning);
}
