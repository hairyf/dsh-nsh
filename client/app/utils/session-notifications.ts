import { effect, Notifications, signal, untracked } from "nsh";
import { alertTitle, publicText, turnOutcome, type AlertKind } from "./notify/chat_alerts";
import { notificationEnabled } from "../../shared/notification-settings";
import { liveActivityOf, learnLiveTitles } from "./notify/live_activity";
import type { SessionSummary } from "../../shared/contracts/models";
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
  kind?: AlertKind;
  preference?: string;
  requestId?: string;
  publicText?: string;
  urgent?: boolean;
  // Shared only by sources reporting the same underlying session update.
  sessionUpdate?: [string, number];
}
export type PublishNotification = (
  event: NotificationEvent,
  eligible: () => boolean,
) => Promise<boolean>;
export type Banner = NotificationEvent & { open: () => void };

const prefix = "dsh:v3:";
const legacy = "classic:v2:";

export function notificationId({ owner, mode, path }: NotificationTarget) {
  return prefix + JSON.stringify([owner, mode, ...path]);
}

export function decode(id: string): NotificationTarget | undefined {
  const classic = id.startsWith(legacy);
  if (!classic && !id.startsWith(prefix)) return;
  let parts: unknown;
  try {
    parts = JSON.parse(id.slice(classic ? legacy.length : prefix.length));
  } catch {
    return;
  }
  if (!Array.isArray(parts) || !parts.every((part) => typeof part === "string" && part.trim()))
    return;
  if (classic)
    return parts.length === 2 ? { owner: parts[0], mode: "classic", path: [parts[1]] } : undefined;
  const [owner, mode, ...path] = parts;
  if (!path.length || (mode === "classic" && path.length !== 1)) return;
  return { owner, mode, path };
}

let permissionRequest: ReturnType<typeof Notifications.requestPermission> | undefined;
export function requestNotificationPermission() {
  return (permissionRequest ??= Notifications.requestPermission().finally(() => {
    permissionRequest = undefined;
  }));
}

// A replaced subscription can still be awaiting permission. It must not
// reserve the event for the new owner, or unlock the newer attempt on exit.
const inFlight = new Map<string, { eligible: () => boolean; submitted: boolean }>();
const delivered = new Set<string>();

export async function showNotification(
  event: NotificationEvent,
  eligible: () => boolean,
  foreground?: (event: NotificationEvent) => boolean,
  native?: (event: NotificationEvent) => boolean,
): Promise<boolean> {
  const { owner, mode, path } = event.target;
  const id = prefix + JSON.stringify([owner, mode, ...path]);
  const key = JSON.stringify(
    event.sessionUpdate ? [owner, ...event.sessionUpdate] : [id, event.eventId],
  );
  if (!event.eventId || !decode(id) || delivered.has(key)) return false;
  const attempt = { eligible, submitted: false };
  try {
    const active = inFlight.get(key);
    if (!eligible() || active?.submitted || active?.eligible()) return false;
    inFlight.set(key, attempt);
    if (!foreground?.(event)) {
      // Permission prompts belong to the user's explicit settings gesture, never to background delivery.
      const permission = await Notifications.permission();
      if (inFlight.get(key) !== attempt || !eligible()) return false;
      if (!foreground?.(event)) {
        if (permission !== "granted") return false;
        attempt.submitted = true;
        if (
          !native?.(event) &&
          !(await Notifications.show({ id, title: event.title, body: event.body }))
        )
          return false;
      }
    }
    delivered.add(key);
    if (delivered.size > 512) delivered.delete(delivered.values().next().value!);
    return true;
  } catch {
    return false;
  } finally {
    if (inFlight.get(key) === attempt) inFlight.delete(key);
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
    allow?: (session: SessionSummary) => boolean;
    action?: (id: string) => boolean;
  },
) {
  let disposed = false;
  let generation = 0;
  let device = "";
  const titles = new Map<string, string>();
  // One summary transition can stand in for the first pending request until
  // its transcript supplies a real event ID. Other requests remain distinct.
  const summaryRequests = new Map<
    string,
    { kind: AlertKind; revision: number; eventId?: string }
  >();
  function send(
    session: SessionSummary,
    kind: AlertKind,
    source = session,
    detail?: string,
    requestId?: string,
  ) {
    if (disposed || session.parentSessionId || session.archived) return;
    const owner = scope(),
      epoch = generation;
    const waiting = kind === "question" || kind === "approval";
    const summary = waiting && !requestId ? summaryRequests.get(source.id) : undefined;
    const zh = store.settings().lang === "zh-CN";
    const name = alertTitle(
      session.title || (owner === device ? titles.get(session.id) : undefined),
      zh,
    );
    return (options?.publish ?? showNotification)(
      {
        target: { owner, mode: "classic", path: [session.id] },
        eventId: JSON.stringify([kind, source.id, requestId ?? source.updatedAt]),
        // Requests can share a turn timestamp with one another and its completion.
        sessionUpdate: waiting ? undefined : [source.id, source.updatedAt],
        title: name,
        body: detail || publicText(kind, zh),
        publicText: publicText(kind, zh),
        kind,
        preference: waiting ? kind : "completion",
        urgent: waiting,
        requestId,
      },
      () => {
        if (
          disposed ||
          generation !== epoch ||
          owner !== scope() ||
          !store.engineReady() ||
          !notificationEnabled(store.settings(), waiting ? kind : "completion") ||
          options?.allow?.(session) === false ||
          (source !== session && options?.allow?.(source) === false) ||
          isViewing(session.id)
        )
          return false;
        const row = store.sessions().find((item) => item.id === session.id);
        if (!row || row.archived || row.parentSessionId) return false;
        if (!waiting) return true;
        const id = requestId ?? summary?.eventId;
        if (!id) return !!summary && summaryRequests.get(source.id) === summary;
        const chat = store.transcript();
        const requests = kind === "question" ? chat.questions : chat.approvals;
        return (
          chat.sessionId === source.id &&
          requests.some((item) => item.sessionId === source.id && item.eventId === id)
        );
      },
    );
  }
  const stop = store.onSessionDone((session) => {
    const transcript = store.transcript?.();
    const reason =
      transcript?.sessionId === session.id ? transcript.turns?.at(-1)?.endReason : undefined;
    const preview = notificationEnabled(store.settings(), "preview", false);
    const outcome = turnOutcome(
      reason || "completed",
      store.settings().lang === "zh-CN",
      preview ? session.preview : undefined,
    );
    return send(session, outcome.kind, session, outcome.text);
  });
  let previous = new Map<string, SessionSummary>();
  if (store.sessions && store.transcript)
    effect(() => {
      if (disposed) return;
      const owner = scope(),
        ready = store.engineReady() && store.settings().notificationsEnabled;
      if (device !== owner || !ready) {
        generation++;
        titles.clear();
        previous.clear();
        summaryRequests.clear();
        device = owner;
      }
      if (!ready) return;
      const rows = store.sessions();
      const current = new Map(rows.map((row) => [row.id, row]));
      const before = previous;
      previous = current;
      for (const [id, request] of summaryRequests) {
        const row = current.get(id);
        if (
          !row ||
          row.archived ||
          row.state !== `waiting-${request.kind}` ||
          row.updatedAt !== request.revision
        )
          summaryRequests.delete(id);
      }
      const root = (row: SessionSummary) => {
        let parent = row;
        const seen = new Set<string>();
        while (parent.parentSessionId && !seen.has(parent.id)) {
          seen.add(parent.id);
          const next = current.get(parent.parentSessionId);
          if (!next) break;
          parent = next;
        }
        return parent;
      };
      const runs = rows
        .filter((s) => !s.archived && s.state === "running")
        .map((s) => ({ target: root(s).id, title: root(s).title, subagent: !!s.parentSessionId }));
      learnLiveTitles(titles, runs);
      untracked(() => {
        const chinese = store.settings().lang === "zh-CN";
        for (const row of rows) {
          const last = before.get(row.id);
          if (!last || row.archived || last.state === row.state) continue;
          const target = root(row);
          const kind =
            row.state === "waiting-approval"
              ? "approval"
              : row.state === "waiting-question"
                ? "question"
                : !row.parentSessionId &&
                    (row.state === "error" ||
                      (last.state === "running" &&
                        row.state === "idle" &&
                        store.transcript().sessionId === row.id &&
                        store.transcript().turnError))
                  ? "failed"
                  : null;
          if (!kind) continue;
          const chat = store.transcript();
          if (
            chat.sessionId === row.id &&
            ((kind === "approval" && chat.approvals?.length) ||
              (kind === "question" && chat.questions?.length))
          )
            continue;
          if (kind !== "failed") summaryRequests.set(row.id, { kind, revision: row.updatedAt });
          const activity = liveActivityOf({
            mood: kind === "failed" ? "error" : "notification",
            target: target.id,
            foreground: false,
            pending:
              kind === "failed" ? [] : [{ target: target.id, question: kind === "question" }],
            runs,
            titles,
            chinese,
          });
          void send(target, kind, row, activity?.text);
        }
      });
    });

  // The host keeps the summary running while an interaction is pending. The
  // followed transcript, not the summary timestamp, identifies each request.
  let followed = "";
  let known = new Set<string>();
  if (store.sessions && store.transcript)
    effect(() => {
      if (disposed) return;
      const owner = scope();
      if (!store.engineReady() || !store.settings().notificationsEnabled) {
        followed = "";
        known.clear();
        return;
      }
      const chat = store.transcript();
      const key = JSON.stringify([owner, chat.sessionId]);
      const baseline = key !== followed;
      followed = key;
      const before = known;
      known = new Set<string>();
      if (!chat.sessionId || (!chat.approvals?.length && !chat.questions?.length)) return;
      const session = store.sessions().find((row) => row.id === chat.sessionId);
      if (!session || session.parentSessionId || session.archived) return;
      for (const kind of ["approval", "question"] as const) {
        const requests = kind === "approval" ? chat.approvals : chat.questions;
        for (const { sessionId, eventId } of requests ?? []) {
          if (sessionId !== session.id || !eventId) continue;
          const id = `${kind}:${eventId}`;
          known.add(id);
          const summary = summaryRequests.get(sessionId);
          if (
            summary?.kind === kind &&
            session.state === `waiting-${kind}` &&
            summary.revision === session.updatedAt
          ) {
            // Bind the fallback to exactly one request, including replays. Its
            // pending permission lookup now expires with the real request.
            summary.eventId ??= eventId;
            if (summary.eventId === eventId) continue;
          }
          if (baseline || before.has(id)) continue;
          untracked(() => {
            const activity = liveActivityOf({
              mood: "notification",
              target: session.id,
              foreground: false,
              runs: [],
              pending: [{ target: session.id, question: kind === "question", eventId }],
              chinese: store.settings().lang === "zh-CN",
            });
            void send(session, kind, session, activity?.text, eventId);
          });
        }
      }
    });

  // A pending press belongs to one connection choice. While the destination
  // loads, leaving it (or choosing a different device) cancels the old intent.
  const pending = signal<{ target: NotificationTarget; origin: string } | null>(null);
  effect(() => {
    const intent = pending();
    if (!intent || disposed) return;
    const { target } = intent;
    const owner = scope();
    if (target.owner !== owner) {
      if (owner !== intent.origin && store.engineReady()) untracked(() => pending.set(null));
      return;
    }
    if (!store.engineReady()) return;
    intent.origin = owner;
    const sessionId = target.path[0];
    if (target.mode === "classic") {
      const row = store.sessions().find((item) => item.id === sessionId);
      if (!row) return; // Still loading the destination's sessions.
      if (row.archived || row.parentSessionId) {
        untracked(() => pending.set(null));
        return;
      }
    }
    const ready =
      target.mode === "classic" || !options?.modeReady ? true : options.modeReady(target.mode);
    if (ready === undefined) return;
    untracked(() => {
      pending.set(null);
      if (!ready) options?.unavailable?.();
      else if (target.mode === "classic") open(sessionId);
      else openMode?.(target);
    });
  });
  const route = (target: NotificationTarget) => {
    if (
      disposed ||
      !decode(prefix + JSON.stringify([target.owner, target.mode, ...target.path])) ||
      (target.mode !== "classic" && (!openMode || options?.accepts?.(target) === false))
    )
      return;
    const origin = scope();
    pending.set({ target, origin });
    if (target.owner !== origin || !store.engineReady()) switchDevice(target.owner);
  };
  const off = Notifications.on("press", ({ id }) => {
    if (options?.action?.(id)) return;
    const target = typeof id === "string" && decode(id);
    if (target) route(target);
  });
  return Object.assign(
    () => {
      disposed = true;
      pending.set(null);
      stop();
      off();
    },
    { route },
  );
}
