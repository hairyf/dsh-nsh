import { cleanup, effect, signal, untracked } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import type { SessionSummary } from "../../../shared/contracts/models";
import { notificationEnabled } from "../../../shared/notification-settings";
import type { NotificationTarget } from "../session-notifications";
import { liveActivityOf, learnLiveTitles, type Pending, type Run } from "./live_activity";

export interface Activity {
  template: string;
  target: NotificationTarget;
  kind: "running" | "waiting" | "done" | "failed";
  title: string;
  text: string;
  publicText: string;
  chip?: string;
  focusChip?: string;
  badgeCount?: number;
  sinceMs?: number;
  requestId?: string;
  eventId?: string;
}

export function classicActivity(
  store: DshStore,
  owner: string,
  foreground: () => boolean,
  allow: (row: SessionSummary) => boolean,
  update: (activity: Activity | null) => void,
) {
  const titles = new Map<string, string>();
  const starts = new Map<string, number>();
  const settled = signal<{ id: string; failed: boolean } | null>(null);
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let previous = new Map<string, string>();
  cleanup(() => clearTimeout(expiry));
  effect(() => {
    const rows = store.sessions().filter((row) => !row.archived && allow(row));
    const active = foreground();
    const current = new Map(rows.map((row) => [row.id, row.state]));
    const ended = rows.find(
      (row) =>
        !row.parentSessionId &&
        previous.get(row.id) === "running" &&
        (row.state === "idle" || row.state === "error"),
    );
    previous = current;
    untracked(() => {
      if (active || ended) {
        clearTimeout(expiry);
        settled.set(
          !active && ended
            ? {
                id: ended.id,
                failed:
                  ended.state === "error" ||
                  (store.transcript().sessionId === ended.id && !!store.transcript().turnError),
              }
            : null,
        );
        if (!active && ended) expiry = setTimeout(() => settled.set(null), 15000);
      }
    });
  });
  effect(() => {
    const settings = store.settings();
    const rows = store.sessions().filter((row) => !row.archived && allow(row));
    const index = new Map(rows.map((row) => [row.id, row]));
    const runs: Run[] = [];
    const pending: Pending[] = [];
    const chat = store.transcript();
    for (const row of rows) {
      let root = row;
      const visited = new Set<string>();
      while (root.parentSessionId && !visited.has(root.id)) {
        visited.add(root.id);
        const parent = index.get(root.parentSessionId);
        if (!parent) break;
        root = parent;
      }
      if (root.parentSessionId) continue;
      const followed = row.id === chat.sessionId;
      const target = root.id;
      if (row.state === "running") {
        const since =
          starts.get(row.id) ?? (followed ? chat.turns.at(-1)?.start : undefined) ?? row.updatedAt;
        starts.set(row.id, since);
        runs.push({ target, title: root.title, subagent: row !== root, since });
      }
      for (const kind of ["approval", "question"] as const) {
        if (!notificationEnabled(settings, kind)) continue;
        const question = kind === "question";
        const requests = followed ? (question ? chat.questions : chat.approvals) : [];
        for (const request of requests)
          pending.push({
            target,
            question,
            eventId: request.eventId,
            approvable: !question && row === root && !!request.clientId,
          });
        if (!requests.length && row.state === "waiting-" + kind) pending.push({ target, question });
      }
    }
    for (const id of starts.keys()) if (index.get(id)?.state !== "running") starts.delete(id);
    const end = notificationEnabled(settings, "completion") ? settled() : null;
    const result =
      end && index.has(end.id) && !runs.some((run) => run.target === end.id) ? end : null;
    const target =
      pending[0]?.target ??
      result?.id ??
      runs.find((run) => run.target === chat.sessionId)?.target ??
      runs[0]?.target;
    const focus = target ? { target, title: index.get(target)?.title } : undefined;
    learnLiveTitles(titles, runs, focus);
    const mood = pending.length
      ? "notification"
      : result
        ? result.failed
          ? "error"
          : "attention"
        : runs.some((run) => run.subagent)
          ? "juggling"
          : /compact|压缩/i.test(chat.workingActivity)
            ? "sweeping"
            : chat.workingActivity
              ? "working"
              : "thinking";
    const info = liveActivityOf({
      mood,
      target,
      runs,
      pending,
      focus,
      foreground: foreground(),
      titles,
      chinese: settings.lang === "zh-CN",
    });
    update(
      info
        ? { ...info, template: "classic", target: { owner, mode: "classic", path: [info.target] } }
        : null,
    );
  });
}
