// Adapted from DS Bot e818174f1 client/activity-row.js, cells.js, transcript-grouping.js
// and mobile/src/screens/chat/activity.ts (Apache-2.0). Copyright 2026 Fei2411 and contributors.
import type { Page, Target, Team, WorkDetail } from "../../shared/api";
import type { TeamState } from "../../notice/connection";
import { t } from "../../notice/i18n.ts";
import { ownWorkOf, workMarkState } from "../../notice/mark-state.ts";
import { workPhrase } from "../../notice/phrases.ts";
import { withLocale } from "./conversation-text.ts";

const thinking = ["Thinking about it", "Weighing the options", "Working out a plan", "Sorting out the details"];
const working = ["On it", "Busy with it", "Moving ahead", "Taking care of it", "Making headway"];
const tools: [RegExp, string][] = [
  [/^cua(_driver_native__|_run_code|$)|^computer_/, "Using the computer"],
  [/web_?search|search_?web/i, "Searching online"],
  [/fetch|browse|browser|web/i, "Reading a page"],
  [/shell|bash|pwsh|powershell|exec|command|terminal/i, "Running shell commands"],
  [/^(read|view|cat)\b|read_/i, "Opening a file"],
  [/grep|glob|list_dir|^ls$|find|search/i, "Looking through files"],
  [/write|edit|patch|apply|replace/i, "Writing changes"],
  [/image|photo|draw/i, "Working on an image"],
];
const actions = new Map(Object.entries({
  capabilities: "Preparing tools", list_secrets: "Checking the keys", ask_user_question: "Waiting for your answer",
  message_bot: "Delegating to another Bot", delegate_work: "Delegating to another Bot", ask_back: "Asking a teammate",
  answer_work: "Answering a teammate", cancel_work: "Cancelling delegated work", note_bot: "Leaving a note",
  stop_bot: "Stopping another Bot", list_bots: "Checking the team", read_own_chat: "Looking back through the chat",
  bot_remember: "Saving to memory", remember: "Saving to memory", bot_forget: "Updating memory", forget: "Updating memory",
  bot_recall: "Checking memory", recall: "Checking memory", create_group: "Creating a group", update_group: "Updating the group",
  delete_group: "Deleting the group", post_to_group: "Posting in the group",
}));
function desktopTool(tool: string) {
  if (tool === "create_bot" || tool === "update_bot") return t(tool === "create_bot" ? "Creating {name}" : "Updating {name}", { name: t("a Bot") });
  if (tool === "read_group_chat") return t("Reading {name}", { name: t("a group chat") });
  const label = actions.get(tool) ?? tools.find(([pattern]) => pattern.test(tool))?.[1];
  return label ? t(label) : undefined;
}

// Local CLI lines can contain a command or file arguments. Only display the activity kind.
function localActivity(note = "") {
  const line = note.replace(/^\s*▸\s*/, "").replaceAll("`", "").replace(/\s+/g, " ").trim();
  const many = /^waiting on (\d+) subagents\b/i.exec(line);
  if (many) return { label: t("Waiting on {count} subagents", { count: Number(many[1]) }), state: "waiting" };
  const one = /^waiting on subagent(?:\s*[·:]\s*(.+))?$/i.exec(line);
  if (one) return { label: one[1] ? t("Waiting on subagent · {role}", { role: one[1] }) : t("Waiting on subagent"), state: "waiting" };
  if (/^(?:subagent|(?:run )?invoke_subagent|subagent_fork|spawn_(?:sub)?agent|swarm)\b/i.test(line)) {
    const role = /^subagent\s*\((.+?)\)(?:\s*:|$)/i.exec(line)?.[1]?.split("·")[0].trim();
    return { label: role ? t("Running subagent · {role}", { role }) : t("Running subagent"), state: "working" };
  }
  const head = line.split(/[\s:()[\]]+/)[0];
  const tool = /^(open|notebookread)$/i.test(head) ? "read" : /^run$/i.test(head) ? "shell" : /^(move|update|delete)$/i.test(head) ? "edit" : head;
  return { label: desktopTool(tool), state: workMarkState({ tool }) };
}

export function elapsedLabel(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000)), hours = Math.floor(total / 3600);
  return `${hours ? `${hours}h ` : ""}${total >= 60 ? `${Math.floor(total / 60) % 60}m ` : ""}${total % 60}s`;
}
const time = (n?: number) => n && Number.isFinite(n) && n > 0 ? n : 0;
export type Speaker = { bot: Target; label: string; state: string; since?: number; switching: boolean };
type Entry = {
  bot: Target; label?: string; pool?: string[]; state: string; since: number; key: string;
  mode: "move" | "prepare" | "work";
};
type Status = { canStop: boolean; entry?: Entry; speakers?: Speaker[] };

// The Bot bridge exposes work snapshots, not the desktop shell's useLive store.
// Never infer a run from a historical steps item, a queued submission or an older room page.
export function replyStatus(team: Team, target: Target, page: Page | undefined, desktop: boolean, paused = false): Status {
  const { kind, id } = target, work = team.work;
  const session = page?.sessionId || target.sessionId || id;
  if (kind === "agent") return { canStop: work?.agents?.[id] != null };
  const room = kind === "room";
  const members = room ? work?.rooms?.[id] ?? [] : [];
  const doing = room ? members[0] : ownWorkOf(team as TeamState, id);
  const detail: WorkDetail = typeof doing === "string" ? {} : doing ?? {};
  const stamp = (times?: Record<string, number>) => time(times?.[session]) || time(times?.[target.sessionId ?? id]) || time(times?.[id]);
  const turn = stamp(work?.turns);
  const running = doing != null;
  if (!desktop) {
    const member = room ? team.bots.find(b => b.id === members[0]?.botId) : undefined;
    if (!running || (room && !member)) return { canStop: running };
    const bot: Target = member ? { ...member, kind: "bot" } : target;
    const label = `${room ? `${bot.name} · ` : ""}${workPhrase(doing)}…`;
    const state = workMarkState(doing);
    return { canStop: true, entry: { bot, label, state, key: `${state}:${label}`, since: 0, mode: "work" } };
  }
  const preparing = !room && !detail.switching && detail.tool === "capabilities";
  const moving = room ? members.find(m => m.self) : detail;
  const canStop = !!turn || (room ? members.some(m => !m.switching) : running && !preparing && !detail.switching);
  if (moving?.switching && moving.folder) return { canStop, entry: {
    bot: target, label: t("Switching working folder") + "…", key: "move", state: "thinking", since: time(moving.since), mode: "move",
  } };
  if (preparing) return { canStop, entry: {
    bot: target, label: workPhrase({ tool: "capabilities", note: detail.note }) + "…", key: `prepare:${detail.note ?? ""}`, state: "working", since: time(detail.since) || turn, mode: "prepare",
  } };
  if (!canStop) return { canStop };
  if (room) {
    const speakers: Speaker[] = [];
    for (const m of members) {
      if (!m.speaking && m.botId !== page?.speaking) continue;
      const bot = team.bots.find(b => b.id === m.botId);
      if (!bot) continue;
      const phrase = m.said || m.note || (m.tool && (desktopTool(m.tool) ?? t("On it")));
      const label = m.tool && phrase ? `${bot.name} · ${phrase.replace(/[\s.。…]+$/u, "")}${!m.said && !m.note && m.target ? ` · ${m.target}` : ""}…` : t("{name} is typing…", { name: bot.name });
      speakers.push({ bot: { ...bot, kind: "bot" }, label, state: workMarkState(m), since: m.since, switching: !!m.switching });
    }
    if (speakers.length) return { canStop, speakers };
  }
  const started = members.filter(m => !m.switching && time(m.since));
  const foreground = started.filter(m => m.tool !== "task");
  const roomStart = (foreground.length ? foreground : started).map(m => time(m.since));
  const steered = stamp(work?.steered);
  const since = Math.max(steered, turn || (roomStart.length ? Math.min(...roomStart) : time(detail.since)));
  const tool = detail.tool;
  const local = (tool === "cli" || tool === "read") && detail.note ? localActivity(detail.note) : undefined;
  const tail = page?.items.findLast(item => item.kind !== "steps" && (!item.sessionId || item.sessionId === session));
  // Host work can persist all the way to turn/end. A live reply takes its place,
  // except for a later tool call or a local subagent wait after 3s of silence.
  const streaming = tail?.kind === "bot" && tail.live;
  const newer = !!time(tail?.time) && time(detail.toolSince) > time(tail?.time);
  if (tool === "group_relay" || (streaming && !newer && !(paused && local?.state === "waiting"))) return { canStop };
  const fresh = steered > time(detail.toolSince);
  const thinkingNow = fresh || (!tool && (!doing || typeof doing !== "string" || doing === "thinking")) || tool === "ask_user" || tool === "request_secret";
  const label = thinkingNow ? undefined : local ? local.label : tool ? desktopTool(tool) : workPhrase(doing);
  const state = thinkingNow ? "thinking" : tool === "ask_user_question" ? "alert" : local?.state ?? workMarkState(doing);
  return { canStop, entry: { bot: target, state, since, mode: "work", key: fresh ? `input:${steered}` : thinkingNow ? "thinking" : `tool:${label ?? ""}`, label: label && label + "…", pool: thinkingNow ? thinking : working } };
}

export type Display = Entry & { shownAt: number; text: string; index: number };
export type Activity = { owner: string; shown?: Display; due?: number; ended?: number; fading?: boolean; runAt: number };

// Only the presentation lingers. Stop always follows the current host snapshot.
export function transition(previous: Activity | undefined, owner: string, status: Status, now: number, desktop: boolean, reduced: boolean, locale: "zh" | "en"): Activity {
  const prev = previous?.owner === owner ? previous : undefined;
  const last = prev?.shown, next = status.entry;
  const runAt = status.canStop ? prev?.runAt || now : 0;
  if (!next) {
    if (!last || status.speakers) return { owner, runAt };
    const ended = prev?.ended ?? now;
    const fadeAt = ended + (desktop ? 0 : 600);
    const clearAt = fadeAt + (reduced ? 0 : desktop ? 140 : 150);
    if (now >= clearAt) return { owner, runAt };
    return { owner, runAt, shown: last, ended, fading: now >= fadeAt, due: now < fadeAt ? fadeAt : clearAt };
  }
  const since = next.since || runAt;
  const same = last && !prev?.fading && last.bot.id === next.bot.id && last.mode === next.mode;
  if (same && last.key !== next.key && next.mode === "work" && now < last.shownAt + 800) {
    return { owner, runAt, shown: { ...last, bot: next.bot, since, state: desktop ? next.state : last.state }, due: last.shownAt + 800 };
  }
  const keep = same && last.key === next.key;
  const index = keep ? last.index : Math.floor(Math.random() * (next.pool?.length ?? 1));
  const text = next.label ?? withLocale(locale, () => `${t(next.pool![index])}…`);
  return { owner, runAt, shown: { ...next, since, text, index, shownAt: keep ? last.shownAt : now } };
}
