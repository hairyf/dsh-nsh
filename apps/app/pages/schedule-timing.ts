import type { Task, TaskTarget, Timing } from "../../../shared/contracts/management";
import { taskRule } from "../../../shared/management";

export type FrequencyPreset = "once" | "minutely" | "hourly" | "daily" | "weekly" | "monthly" | "advanced";

export interface TaskEditorDraft {
  title: string;
  prompt: string;
  target: "session" | "new_once" | "new";
  sessionId: string;
  workspaceId: string;
  frequency: FrequencyPreset;
  interval: number;
  start: string; // YYYY-MM-DDTHH:MM:SS
  timeZone: string;
  rrule: string;
  weekdays: number[]; // ISO 1=Mon..7=Sun
  monthDay: number;
  dailyTime: string; // HH:MM
}

const RRULE_DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const ZH_DAYS = ["一", "二", "三", "四", "五", "六", "日"] as const;
const EN_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export const COMMON_TIME_ZONES: string[] = (() => {
  const sys = systemTimeZone();
  const list = [
    sys,
    "Asia/Shanghai",
    "Asia/Tokyo",
    "Asia/Seoul",
    "Asia/Singapore",
    "Asia/Hong_Kong",
    "Asia/Taipei",
    "UTC",
    "Europe/London",
    "Europe/Berlin",
    "Europe/Paris",
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "Australia/Sydney",
  ];
  return Array.from(new Set(list));
})();

export function defaultTiming(): Omit<TaskEditorDraft, "title" | "prompt" | "target" | "sessionId" | "workspaceId"> {
  const date = new Date(Date.now() + 60 * 60_000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  const start = `${local.toISOString().slice(0, 16)}:00`;
  const day = Number(start.slice(8, 10)) || 1;
  const weekday = ((new Date(`${start.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return {
    frequency: "once",
    interval: 1,
    start,
    timeZone: systemTimeZone(),
    rrule: "",
    weekdays: [weekday],
    monthDay: day,
    dailyTime: start.slice(11, 16),
  };
}

export function newTaskDraft(defaultWorkspaceId = "", prefill?: { title?: string; prompt?: string } | null): TaskEditorDraft {
  return {
    ...defaultTiming(),
    title: prefill?.title ?? "",
    prompt: prefill?.prompt ?? "",
    target: "new_once",
    sessionId: "",
    workspaceId: defaultWorkspaceId,
  };
}

function parseDtStart(raw: string): { date: string; time: string; zone?: string } | null {
  const m = /^DTSTART(?:;TZID=([^:;]+))?:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/i.exec(raw.trim());
  if (!m) return null;
  return {
    zone: m[1],
    date: `${m[2]}-${m[3]}-${m[4]}`,
    time: `${m[5]}:${m[6]}:${m[7]}`,
  };
}

function parseRRuleString(text: string): Partial<TaskEditorDraft> | null {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let dt: ReturnType<typeof parseDtStart> = null;
  let ruleLine = "";
  for (const line of lines) {
    if (line.startsWith("DTSTART")) dt = parseDtStart(line);
    else if (line.startsWith("RRULE:")) ruleLine = line.slice(6);
  }
  if (!ruleLine) return null;
  const kv = new Map<string, string>();
  for (const part of ruleLine.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) kv.set(part.slice(0, idx).toUpperCase(), part.slice(idx + 1).toUpperCase());
  }
  const freq = kv.get("FREQ");
  const interval = Math.max(1, Number(kv.get("INTERVAL") ?? 1) || 1);
  const base: Partial<TaskEditorDraft> = {
    interval,
    rrule: text,
    ...(dt ? { start: `${dt.date}T${dt.time}`, dailyTime: dt.time.slice(0, 5) } : {}),
    ...(dt?.zone ? { timeZone: dt.zone } : {}),
  };
  if (freq === "DAILY" && kv.get("COUNT") === "1") {
    return { ...base, frequency: "once" };
  }
  if (freq === "MINUTELY" && kv.size <= 2) {
    return { ...base, frequency: "minutely" };
  }
  if (freq === "HOURLY" && kv.size <= 2) {
    return { ...base, frequency: "hourly" };
  }
  if (freq === "DAILY") {
    const bh = kv.get("BYHOUR");
    const bm = kv.get("BYMINUTE");
    const hh = bh != null ? String(Number(bh)).padStart(2, "0") : base.dailyTime?.slice(0, 2) ?? "09";
    const mm = bm != null ? String(Number(bm)).padStart(2, "0") : base.dailyTime?.slice(3, 5) ?? "00";
    return { ...base, frequency: "daily", dailyTime: `${hh}:${mm}` };
  }
  if (freq === "WEEKLY" && kv.has("BYDAY")) {
    const days = kv.get("BYDAY")!.split(",").map(d => RRULE_DAYS.indexOf(d as typeof RRULE_DAYS[number]) + 1).filter(n => n > 0).sort((a, b) => a - b);
    if (days.length) return { ...base, frequency: "weekly", weekdays: days };
  }
  if (freq === "MONTHLY" && kv.has("BYMONTHDAY")) {
    const day = Number(kv.get("BYMONTHDAY")!.split(",")[0]);
    if (Number.isInteger(day) && day >= 1 && day <= 31) {
      return { ...base, frequency: "monthly", monthDay: day };
    }
  }
  return { ...base, frequency: "advanced" };
}

export function taskDraft(task: Task): TaskEditorDraft {
  const base = defaultTiming();
  const target: TaskEditorDraft["target"] = task.target?.kind ?? (task.sessionId ? "session" : "new_once");
  const sessionId = task.target?.kind === "session" ? task.target.sessionId : task.sessionId ?? "";
  const workspaceId = task.target && task.target.kind !== "session" ? task.target.create?.workspaceId ?? "" : "";
  const timeZone = task.timeZone || base.timeZone;
  const hhmm = task.time?.slice(0, 5) || base.dailyTime;

  let timing: Partial<TaskEditorDraft> = {};
  if (task.kind === "rrule" && (task.rrule || task.expression)) {
    const parsed = parseRRuleString(task.rrule || task.expression || "");
    timing = parsed ?? { frequency: "advanced", rrule: task.rrule || task.expression || "", timeZone };
  } else if (task.kind === "cron") {
    timing = { frequency: "advanced", rrule: task.expression ?? "", timeZone };
  } else if (task.kind === "daily") {
    timing = { frequency: "daily", dailyTime: hhmm, timeZone };
  } else if (task.kind === "weekly") {
    timing = { frequency: "weekly", dailyTime: hhmm, weekdays: task.weekdays?.length ? [...task.weekdays] : base.weekdays, timeZone };
  } else if (task.kind === "every") {
    const secs = task.everySeconds ?? 3600;
    if (secs >= 3600 && secs % 3600 === 0) timing = { frequency: "hourly", interval: secs / 3600, timeZone };
    else if (secs >= 60 && secs % 60 === 0) timing = { frequency: "minutely", interval: secs / 60, timeZone };
    else timing = { frequency: "minutely", interval: Math.max(1, Math.round(secs / 60)), timeZone };
  } else if (task.kind === "at" && task.scheduledAt) {
    const d = new Date(task.scheduledAt);
    if (!Number.isNaN(d.getTime())) {
      const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString();
      timing = { frequency: "once", start: `${local.slice(0, 16)}:00`, dailyTime: local.slice(11, 16), timeZone };
    }
  } else {
    timing = { frequency: "advanced", rrule: task.expression ?? task.rrule ?? "", timeZone };
  }

  return {
    ...base,
    ...timing,
    title: task.title ?? "",
    prompt: task.prompt ?? "",
    target,
    sessionId,
    workspaceId,
  };
}

export function timingFromDraft(draft: TaskEditorDraft): Timing {
  const zone = draft.timeZone.trim() || systemTimeZone();
  if (draft.frequency === "advanced") {
    const raw = draft.rrule.trim();
    if (/^(DTSTART|RRULE:)/im.test(raw)) return { kind: "rrule", rrule: raw };
    return { kind: "cron", cron: { expression: raw, time_zone: zone } };
  }
  const safeInterval = Math.max(1, Math.floor(draft.interval) || 1);
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(draft.start.slice(0, 10))
    ? draft.start.slice(0, 10)
    : defaultTiming().start.slice(0, 10);
  const timePart = draft.frequency === "daily"
    ? `${draft.dailyTime.slice(0, 5)}:00`
    : /^\d{2}:\d{2}/.test(draft.start.slice(11))
      ? `${draft.start.slice(11, 16)}:00`
      : `${draft.dailyTime.slice(0, 5)}:00`;
  const stamp = `${datePart}T${timePart}`.replace(/[-:]/g, "");
  let rule: string;
  switch (draft.frequency) {
    case "once":
      rule = "FREQ=DAILY;COUNT=1";
      break;
    case "minutely":
      rule = `FREQ=MINUTELY;INTERVAL=${safeInterval}`;
      break;
    case "hourly":
      rule = `FREQ=HOURLY;INTERVAL=${safeInterval}`;
      break;
    case "daily": {
      const [h, m] = timePart.split(":");
      rule = `FREQ=DAILY;INTERVAL=${safeInterval};BYHOUR=${Number(h)};BYMINUTE=${Number(m)}`;
      break;
    }
    case "weekly": {
      const days = draft.weekdays.length ? draft.weekdays : [1];
      rule = `FREQ=WEEKLY;INTERVAL=${safeInterval};BYDAY=${days.map(d => RRULE_DAYS[d - 1]).filter(Boolean).join(",")}`;
      break;
    }
    case "monthly":
      rule = `FREQ=MONTHLY;INTERVAL=${safeInterval};BYMONTHDAY=${Math.max(1, Math.min(31, Math.floor(draft.monthDay) || 1))},-1;BYSETPOS=1`;
      break;
  }
  return { kind: "rrule", rrule: `DTSTART;TZID=${zone}:${stamp}\nRRULE:${rule}` };
}

export function targetFromDraft(draft: TaskEditorDraft, original?: Task): TaskTarget {
  if (draft.target === "session") {
    return { kind: "session", sessionId: draft.sessionId };
  }
  const prev = original?.target && original.target.kind !== "session" ? original.target.create : undefined;
  const create: { workspaceId?: string; cwd?: string; agentPreset?: string } = {};
  if (draft.workspaceId) create.workspaceId = draft.workspaceId;
  else if (prev?.cwd) create.cwd = prev.cwd;
  if (prev?.agentPreset && (prev.workspaceId ?? "") === draft.workspaceId) create.agentPreset = prev.agentPreset;
  return { kind: draft.target, create };
}

export function taskNextRunAt(task: Task): string | undefined {
  if (task.deliveryFloorEndsAt && task.scheduledAt) {
    return Date.parse(task.deliveryFloorEndsAt) > Date.parse(task.scheduledAt)
      ? task.deliveryFloorEndsAt
      : task.scheduledAt;
  }
  return task.nextRunAt ?? task.deliveryFloorEndsAt ?? task.scheduledAt;
}

export function taskSessionId(task: Task): string | undefined {
  if (task.target?.kind === "new") return task.lastDelivery?.targetSessionId;
  return task.target?.sessionId ?? task.sessionId ?? task.lastDelivery?.targetSessionId;
}

export function draftValidationError(draft: TaskEditorDraft, t: (zh: string, en: string) => string): string | null {
  if (!draft.title.trim()) return t("请输入任务名称", "Enter a task name");
  if (draft.title.trim().length > 120) return t("任务名称不能超过 120 字", "Task name must be 120 characters or fewer");
  if (!draft.prompt.trim()) return t("请输入执行指令", "Enter an instruction");
  if (draft.target === "session" && !draft.sessionId) return t("请选择目标会话", "Select a target conversation");
  if (draft.frequency === "weekly" && !draft.weekdays.length) return t("请至少选择一天", "Select at least one weekday");
  if (draft.frequency === "monthly" && (!Number.isInteger(draft.monthDay) || draft.monthDay < 1 || draft.monthDay > 31)) {
    return t("每月日期需在 1 到 31 之间", "Day of month must be between 1 and 31");
  }
  if (draft.frequency === "advanced" && !draft.rrule.trim()) return t("请输入自定义规则", "Enter a custom rule");
  return null;
}

export function formatTaskFrequency(task: Task, t: (zh: string, en: string) => string): string {
  const isZh = t("zh", "en") === "zh";
  const d = taskDraft(task);
  const time = d.frequency === "daily" ? d.dailyTime.slice(0, 5) : d.start.slice(11, 16);
  switch (d.frequency) {
    case "once":
      return t(`仅一次 ${d.start.slice(0, 10).replaceAll("-", "/")} ${time}`, `Once on ${d.start.slice(0, 10)} ${time}`);
    case "minutely":
      return d.interval === 1 ? t("每分钟", "Every minute") : t(`每 ${d.interval} 分钟`, `Every ${d.interval} min`);
    case "hourly":
      return d.interval === 1 ? t("每小时", "Every hour") : t(`每 ${d.interval} 小时`, `Every ${d.interval} hr`);
    case "daily":
      return d.interval === 1 ? t(`每天 ${time}`, `Daily at ${time}`) : t(`每 ${d.interval} 天 ${time}`, `Every ${d.interval} days at ${time}`);
    case "weekly": {
      const sorted = [...d.weekdays].sort((a, b) => a - b);
      const isWeekdays = sorted.length === 5 && sorted.every((v, i) => v === i + 1);
      if (isWeekdays && d.interval === 1) return t(`工作日 ${time}`, `Weekdays at ${time}`);
      const names = sorted.map(n => isZh ? ZH_DAYS[n - 1] : EN_DAYS[n - 1]).filter(Boolean).join(isZh ? "、" : ", ");
      return d.interval === 1
        ? t(`每周${names} ${time}`, `Weekly (${names}) at ${time}`)
        : t(`每 ${d.interval} 周 ${names} ${time}`, `Every ${d.interval} wk (${names}) at ${time}`);
    }
    case "monthly":
      return d.interval === 1
        ? t(`每月 ${d.monthDay} 日 ${time}`, `Monthly on day ${d.monthDay} at ${time}`)
        : t(`每 ${d.interval} 个月 ${d.monthDay} 日 ${time}`, `Every ${d.interval} mo on day ${d.monthDay} at ${time}`);
    default:
      return taskRule(task) || d.rrule || task.kind;
  }
}

export function formatNextRun(iso: string | undefined, lang: string, t: (zh: string, en: string) => string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const date = new Date(ms);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  const stamp = `${mm}/${dd} ${hh}:${min}`;
  const diffSec = Math.round((ms - Date.now()) / 1000);
  if (diffSec < 0) return stamp;
  const mins = Math.max(1, Math.round(diffSec / 60));
  if (mins < 60) return `${stamp} · ${t(`${mins} 分钟后`, `in ${mins}m`)}`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${stamp} · ${t(`${hours} 小时后`, `in ${hours}h`)}`;
  const days = Math.round(hours / 24);
  return `${stamp} · ${t(`${days} 天后`, `in ${days}d`)}`;
}

export function taskStatusOf(task: Task): "active" | "paused" | "ended" {
  if (task.status === "paused") return "paused";
  if (task.status === "ended" || task.status === "inactive" || task.status === "completed") return "ended";
  return "active";
}
