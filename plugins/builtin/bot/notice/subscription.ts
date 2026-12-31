import { cleanup, effect, lifecycle, signal, untracked } from "nsh";

import type { DshStore } from "../../../../client/shared/app-store";
import { notificationEnabled } from "../../../../client/shared/notification-settings";
import type { Activity } from "../../../../client/app/utils/notify/activity";
import { snippet } from "../../../../client/app/utils/notify/chat_alerts";
import { currentPart, keyOf, roster, type Team } from "../shared/api";
import { dsBotMeta } from "../meta";

import { setLang } from "./i18n";
import { pendingItemsOf } from "./pending";
import { reduceLiveActivity, type LiveActivitySnapshot } from "./live-activity";
import {
  classifyNotice,
  formatNoticeNotification,
  parseOpenChatUrl,
  readNotifyPrefsFromRecord,
} from "./notifications";
import type { InboxItem, TeamState } from "./connection";
import type { ModeNotifications } from "../../../../client/inject/app-types";
import type { PublishNotification } from "../../../../client/app/utils/session-notifications";
import { botApi } from "../shared/api";

type Source = { owner: string; team: () => Team | undefined; selected: () => string };
const sources = new WeakMap<DshStore, ReturnType<typeof signal<Source | null>>>();
function sourceFor(store: DshStore) {
  let source = sources.get(store);
  if (!source) sources.set(store, source = signal<Source | null>(null));
  return source;
}

type TeamSessions = { owner: string; ids: Set<string> };
const sessions = new WeakMap<DshStore, ReturnType<typeof signal<TeamSessions | null>>>();
function sessionsFor(store: DshStore) {
  let state = sessions.get(store);
  if (!state) sessions.set(store, state = signal<TeamSessions | null>(null));
  return state;
}

export function botSessionIds(store: DshStore) {
  const snapshot = sessionsFor(store)();
  return snapshot?.owner === store.deviceScope() ? snapshot.ids : undefined;
}

// Bots and rooms may work inside regular projects. Agent sessions are ordinary DSH chats.
function teamSessionIds(team: Team) {
  const ids = new Set<string>();
  for (const row of [...team.bots, ...(team.rooms ?? [])]) {
    ids.add(currentPart(row));
    for (const id of row.parts ?? []) ids.add(id);
    for (const id of row.ownParts ?? []) ids.add(id);
    for (const id of Object.values(row.memberSessions ?? {})) ids.add(id);
  }
  return ids;
}

// The mounted mode supplies its existing feed. Otherwise the subscription owns
// a single incremental poll on the same authenticated connection.
export const botNotifications: ModeNotifications = {
  accepts: (path) =>
    (path.length === 1 && path[0] === "needs") ||
    (path.length === 2 && ["room", "bot", "agent"].includes(path[0])),
  subscribe(store, owner, publish, activity, foreground = () => lifecycle() === "active") {
    const source = sourceFor(store);
    const sessionIds = sessionsFor(store);
    cleanup(() => sessionIds.set(null));
    function index(team: Team) {
      const ids = teamSessionIds(team);
      untracked(() => {
        const prev = sessionIds();
        if (prev?.owner === owner && ids.size === prev.ids.size && [...ids].every(id => prev.ids.has(id))) return;
        sessionIds.set({ owner, ids });
      });
    }
    const api = botApi(store);
    const mounted = () => {
      const feed = source();
      return feed?.owner === owner ? feed : undefined;
    };
    const current = () =>
      store.engineReady() && store.deviceScope() === owner && store.settings().notificationsEnabled;
    const observer = observe(
      store,
      owner,
      () => mounted()?.selected() ?? "",
      publish,
      activity,
      foreground,
    );
    if (activity)
      effect(() => {
        foreground();
        store.settings();
        mounted()?.selected();
        untracked(observer.refresh);
      });
    effect(() => {
      const feed = mounted();
      const team = feed?.team();
      if (team) index(team);
      if (!current()) { observer.accept(undefined); return; }
      if (feed) {
        if (team) observer.accept(team);
        return;
      }
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      cleanup(() => { stopped = true; clearTimeout(timer); });
      async function poll() {
        if (stopped || !current()) return;
        let delay = 5000;
        try {
          const next = await api.state(observer.snapshot());
          if (!stopped && current()) {
            index(next);
            observer.accept(next);
          }
        } catch { delay = 15000; }
        if (!stopped && current()) timer = setTimeout(poll, delay);
      }
      untracked(() => { void poll(); });
    });
  },
};

export function watchBotNotifications(
  store: DshStore,
  owner: string,
  team: () => Team | undefined,
  selected: () => string,
) {
  const binding = sourceFor(store);
  const feed = {owner, team, selected};
  binding.set(feed);
  cleanup(() => { if (binding() === feed) binding.set(null); });
}

// Both sources advance the same delta baseline. Keep it while a newly mounted feed is loading.
function observe(
  store: DshStore,
  owner: string,
  selected: () => string,
  publish: PublishNotification,
  update: ((notice: Activity | null) => void) | undefined,
  foreground: () => boolean,
) {
  let disposed = false;
  let previous: Team | undefined;
  let activity: LiveActivitySnapshot | undefined;
  let lastSettle: string | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    disposed = true;
    clearTimeout(expiry);
    update?.(null);
  });
  const prefs = readNotifyPrefsFromRecord({ notifyPreview: "off", notifyBgMode: "off" });
  function project(next: Team) {
    clearTimeout(expiry);
    const locale = store.settings().lang.startsWith('zh') ? 'zh' : 'en';
    setLang(locale);
    const current = roster(next).find(row=>keyOf(row)===selected());
    prefs.preview = notificationEnabled(store.settings(), "preview", false);
    const result = reduceLiveActivity(next as TeamState, {
      acceptsPending: (item) =>
        notificationEnabled(store.settings(), item.kind === "question" ? "question" : "approval"),
      hostId: owner,
      prefs,
      locale,
      prevSnapshot: activity,
      isForeground: foreground(),
      activeChat: current ? { kind: current.kind, id: current.id } : null,
    });
    activity = result.nextSnapshot;
    const payload = result.payload;
    const link = parseOpenChatUrl(payload.deepLink);
    const { kind, title, text, publicText } = payload;
    update?.(
      payload.active && link && kind && title && text && publicText
        ? {
            ...payload,
            template: "bot",
            kind,
            title,
            text,
            publicText,
            target: { owner, mode: dsBotMeta.id, path: link.id ? [link.kind, link.id] : ["needs"] },
          }
        : null,
    );
    if (result.settleDelayMs)
      expiry = setTimeout(() => {
        if (!disposed && previous === next && store.deviceScope() === owner) project(next);
      }, result.settleDelayMs);
    return result.payload;
  }
  function accept(next: Team | undefined) {
    const before = previous;
    previous = next;
    if (!next) {
      clearTimeout(expiry);
      activity = undefined;
      update?.(null);
      return;
    }
    if (next === before) return;
    untracked(() => {
      if (!store.settings().notificationsEnabled) return;
      const payload = project(next);
      if (!before) return;
      const settled = payload.kind==='done' || payload.kind==='failed' ? parseOpenChatUrl(payload.deepLink) : null;
      const old = new Map(roster(before).map(row => [keyOf(row),row]));
      const known = new Set(pendingItemsOf(before as TeamState).map(item=>item.key));
      const pending = pendingItemsOf(next as TeamState).filter(item=>!known.has(item.key));
      // Older hosts omit botId on room approvals and have no inbox projection.
      if (!next.inbox) for (const a of next.work?.approvals ?? []) {
        if (a.botId || a.answerable===false || before.work?.approvals?.some(b=>b.id===a.id && b.answerable!==false)) continue;
        pending.push({kind:'approval',key:`a-${a.id}`,roomId:a.roomId,sessionId:a.sessionId,at:0,summary:'',group:'decide'});
      }
      for (const row of roster(next)) {
        const key = keyOf(row),
          prior = old.get(key);
        const notify = (
          kind: string,
          eventId: string,
          botId?: string,
          need?: InboxItem["need"],
          inboxOnly = false,
        ) => {
          const notice = {
            kind,
            need,
            botId: botId ?? row.id,
            roomId: row.kind === "room" ? row.id : undefined,
            name: row.kind === "room" ? next.bots.find((bot) => bot.id === botId)?.name : row.name,
            title: row.kind === "room" ? row.name : undefined,
            text: kind === "message" || kind === "group" ? snippet(row.preview) : undefined,
          };
          const info = classifyNotice(notice,owner);
          if (!info) return;
          const urgent = info.category === "needs_you";
          const preference = urgent
            ? kind === "question"
              ? "question"
              : "approval"
            : row.kind === "room"
              ? "botGroups"
              : "botReplies";
          const content = formatNoticeNotification(notice, { preview: prefs.preview });
          void publish(
            {
              target: {
                owner,
                mode: dsBotMeta.id,
                path: inboxOnly ? ["needs"] : [row.kind, row.id],
              },
              preference,
              eventId,
              ...content,
              urgent,
              publicText: formatNoticeNotification(notice, { preview: false }).body,
              sessionUpdate:
                eventId.startsWith("activity:") && row.sessionId && row.lastAt
                  ? [row.sessionId, row.lastAt]
                  : undefined,
            },
            () =>
              !disposed &&
              notificationEnabled(store.settings(), preference) &&
              store.deviceScope() === owner &&
              store.engineReady() &&
              (inboxOnly || selected() !== key || !foreground()),
          );
        };
        const requests = pending.filter(item=>item.roomId ? row.kind==='room' && item.roomId===row.id :
          item.botId ? row.kind==='bot' && item.botId===row.id : !!item.sessionId && item.sessionId===row.sessionId);
        for (const item of requests)
          notify(
            item.kind === "event-alert" ? "alert" : item.kind,
            item.key,
            item.botId,
            item.need,
            item.inboxOnly,
          );
        if (requests.length || !prior) continue;
        if (settled?.kind===row.kind && settled.id===row.id && payload.eventId && payload.eventId!==lastSettle) {
          lastSettle=payload.eventId;
          notify(payload.kind==='done'?'done':'blocked',`activity:${row.lastAt ?? payload.eventId}`);
        } else if (row.lastAt && row.lastAt>(prior.lastAt??0) && row.preview && row.preview!==prior.preview &&
                   (row.lastBotAt===undefined || row.lastBotAt>(prior.lastBotAt??0))) {
          notify(row.kind==='room'?'group':'message',`activity:${row.lastAt}`);
        }
      }
    });
  }
  return {
    accept,
    snapshot: () => previous,
    refresh: () => {
      if (previous && !disposed) project(previous);
    },
  };
}
