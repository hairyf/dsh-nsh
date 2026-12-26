import { effect, Notifications, signal, untracked } from "nsh";
import { alertTitle, publicText, turnOutcome, type AlertKind } from './notify/chat_alerts';
import { liveActivityOf, learnLiveTitles } from './notify/live_activity';
import type { SessionSummary } from '../../shared/contracts/models';
import type { DshStore } from "../../shared/app-store";

export interface NotificationTarget {
  owner: string;
  mode: string;
  path: string[];
}

export interface NotificationEvent {
  target: NotificationTarget;
  eventId: string;
  title: string;
  body: string;
  // Shared only by sources reporting the same underlying session update.
  sessionUpdate?: [string, number];
}
export type PublishNotification = (event: NotificationEvent, eligible: () => boolean) => Promise<boolean>;
export type Banner = NotificationEvent & { open: () => void };

const prefix = "dsh:v3:";
const legacy = "classic:v2:";

function decode(id: string): NotificationTarget | undefined {
  const classic = id.startsWith(legacy);
  if (!classic && !id.startsWith(prefix)) return;
  let parts: unknown;
  try { parts = JSON.parse(id.slice(classic ? legacy.length : prefix.length)); } catch { return; }
  if (!Array.isArray(parts) || !parts.every(part => typeof part === "string" && part.trim())) return;
  if (classic) return parts.length === 2 ? {owner: parts[0], mode: "classic", path: [parts[1]]} : undefined;
  const [owner, mode, ...path] = parts;
  if (!path.length || (mode === "classic" && path.length !== 1)) return;
  return {owner, mode, path};
}

let permissionRequest: ReturnType<typeof Notifications.requestPermission> | undefined;
export function requestNotificationPermission() {
  return permissionRequest ??= Notifications.requestPermission().finally(() => { permissionRequest = undefined; });
}

const inFlight = new Set<string>();
const delivered = new Set<string>();

export async function showNotification(
  event: NotificationEvent,
  eligible: () => boolean,
  foreground?: (event: NotificationEvent) => boolean,
): Promise<boolean> {
  const {owner, mode, path} = event.target;
  const id = prefix + JSON.stringify([owner, mode, ...path]);
  const key = JSON.stringify(event.sessionUpdate ? [owner, ...event.sessionUpdate] : [id, event.eventId]);
  if (!event.eventId || !decode(id) || delivered.has(key) || inFlight.has(key)) return false;
  inFlight.add(key);
  try {
    if (!eligible()) return false;
    if (!foreground?.(event)) {
      // Permission prompts belong to the user's explicit settings gesture, never to background delivery.
      const permission = await Notifications.permission();
      if (!eligible()) return false;
      if (!foreground?.(event) && (permission !== "granted" ||
        !await Notifications.show({id, title: event.title, body: event.body}))) return false;
    }
    delivered.add(key);
    if (delivered.size > 512) delivered.delete(delivered.values().next().value!);
    return true;
  } catch {
    return false;
  } finally {
    inFlight.delete(key);
  }
}

export function listenForSessionNotifications(
  store: DshStore,
  open: (id: string) => void,
  isViewing: (id: string) => boolean,
  scope: () => string,
  switchDevice: (owner: string) => void,
  openMode?: (target: NotificationTarget) => void,
  options?: {
    publish?: PublishNotification;
    accepts?: (target: NotificationTarget) => boolean;
    modeReady?: (mode: string) => boolean | undefined;
    unavailable?: () => void;
  },
) {
  let disposed = false;
  const titles = new Map<string,string>();
  function send(session:SessionSummary, kind:AlertKind, source=session, detail?:string) {
    if (session.parentSessionId || session.archived) return;
    const owner = scope();
    const zh = store.settings().lang === "zh-CN";
    const name = alertTitle(session.title || titles.get(session.id),zh);
    return (options?.publish ?? showNotification)({
      target: {owner, mode: "classic", path: [session.id]},
      eventId: `${kind}:${source.id}:${source.updatedAt}`,
      sessionUpdate: [source.id, source.updatedAt],
      title: name,
      body: detail || publicText(kind,zh),
    }, () => !disposed && owner === scope() && store.engineReady() && store.settings().notificationsEnabled && !isViewing(session.id));
  }
  const stop = store.onSessionDone(session => {
    const transcript=store.transcript?.();
    const reason=transcript?.sessionId===session.id ? transcript.turns?.at(-1)?.endReason : undefined;
    const outcome=turnOutcome(reason || 'completed',store.settings().lang==='zh-CN');
    return send(session,outcome.kind,session,outcome.text);
  });
  let previous = new Map<string,SessionSummary>();
  let device = '';
  if (store.sessions && store.transcript) effect(()=>{
    const owner=scope(), rows=store.sessions(), ready=store.engineReady();
    if (device!==owner || !ready) {titles.clear();previous.clear();device=owner;}
    if (!ready || disposed) return;
    const current=new Map(rows.map(row=>[row.id,row]));
    const before=previous;
    previous=current;
    const root=(row:SessionSummary)=>{
      let parent=row;
      const seen=new Set<string>();
      while(parent.parentSessionId && !seen.has(parent.id)) {
        seen.add(parent.id);
        const next=current.get(parent.parentSessionId);
        if (!next) break;
        parent=next;
      }
      return parent;
    };
    const runs=rows.filter(s=>!s.archived && s.state==='running').map(s=>({target:root(s).id,title:root(s).title,subagent:!!s.parentSessionId}));
    learnLiveTitles(titles,runs);
    untracked(()=>{
      const chinese=store.settings().lang==='zh-CN';
      for (const row of rows) {
        const last=before.get(row.id);
        if (!last || row.archived || last.state===row.state) continue;
        const target=root(row);
        const kind=row.state==='waiting-approval'?'approval':row.state==='waiting-question'?'question':
          !row.parentSessionId && (row.state==='error' || (last.state==='running' && row.state==='idle' &&
            store.transcript().sessionId===row.id && store.transcript().turnError))?'failed':null;
        if (!kind) continue;
        const activity=liveActivityOf({mood:kind==='failed'?'error':'notification',target:target.id,foreground:false,
          pending:kind==='failed'?[]:[{target:target.id,question:kind==='question'}],runs,titles,chinese});
        void send(target,kind,row,activity?.text);
      }
    });
  });

  const pending = signal<NotificationTarget | null>(null);
  effect(() => {
    const target = pending();
    if (!target || disposed || target.owner !== scope() || !store.engineReady()) return;
    const sessionId = target.path[0];
    if (target.mode === "classic" && !store.sessions().some(row => row.id === sessionId && !row.parentSessionId && !row.archived)) return;
    const ready = target.mode === "classic" || !options?.modeReady ? true : options.modeReady(target.mode);
    if (ready === undefined) return;
    pending.set(null);
    untracked(() => {
      if (!ready) options?.unavailable?.();
      else if (target.mode === "classic") open(sessionId);
      else openMode?.(target);
    });
  });
  const route = (target: NotificationTarget) => {
    if (disposed || (target.mode !== "classic" && (!openMode || options?.accepts?.(target) === false))) return;
    pending.set(target);
    if (target.owner !== scope() || !store.engineReady()) switchDevice(target.owner);
  };
  const off = Notifications.on("press", ({id}) => {
    const target = typeof id === "string" && decode(id);
    if (target) route(target);
  });
  return Object.assign(() => { disposed = true; pending.set(null); stop(); off(); }, {route});
}
