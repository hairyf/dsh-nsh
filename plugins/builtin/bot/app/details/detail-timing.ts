// ds-bot/src/client/schedules.js: preserve the service's clock, interval and weekday conventions.
import { drawerCopy } from "./detail-copy";
import type { Translate } from "../contracts";
import type { Schedule } from "./detail-data";
export type CheckResult = {
  durationMs?: number;
  outcome: string;
  summary?: string;
  dryRun?: boolean;
  error?: string;
};
const POLL_MS = 30_000;
const PENDING_POLL_MS = 1_000;
const pad = (number: number) => String(number).padStart(2, "0");
function inAnHour() {
  const date = new Date(Date.now() + 3600_000);
  date.setMinutes(0, 0, 0);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00`;
}
const KINDS = [
  ["at", "Once"],
  ["daily", "Every day"],
  ["weekly", "Every week"],
  ["every", "Repeat"],
] as const;
const UNITS = [
  ["minutes", 1, "minutes"],
  ["hours", 60, "hours"],
  ["days", 1440, "days"],
] as const;
export function scheduleText(translate: Translate) {
  const t = drawerCopy(translate),
    dateLocale = () => translate("zh-CN", "en-US");
  const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  // The time of day as the service keeps it, HH:mm:ss.SSS: whole minutes show as HH:mm, and a
  // task set to a second past the minute keeps its seconds, so the row says when it fires.
  const clock = (time?: string) => {
    const text = String(time ?? "");
    const [, minutes, seconds] = /^(\d\d:\d\d)(?::(\d\d))?/.exec(text) ?? [];
    if (minutes === undefined) return text.slice(0, 5);
    return seconds === undefined || seconds === "00" ? minutes : `${minutes}:${seconds}`;
  };
  const when = (ms: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(dateLocale(), options).format(ms);
  function dayAndTime(ms: number) {
    const sameYear = new Date(ms).getFullYear() === new Date().getFullYear();
    return when(ms, {
      ...(sameYear ? {} : { year: "numeric" }),
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  function weekdayNames(days: number[]) {
    const names = days.map((day) =>
      when(Date.UTC(2024, 0, day), { weekday: "short", timeZone: "UTC" }),
    );
    return names.join(dateLocale().startsWith("zh") || dateLocale().startsWith("ja") ? "、" : ", ");
  }
  function everyText(seconds: number) {
    if (seconds % 86400 === 0)
      return seconds === 86400
        ? t("Every day")
        : t("Every {count} days", { count: seconds / 86400 });
    if (seconds % 3600 === 0)
      return seconds === 3600
        ? t("Every hour")
        : t("Every {count} hours", { count: seconds / 3600 });
    return t("Every {count} minutes", { count: Math.round(seconds / 60) });
  }

  // How often a task runs, in the user's words.
  function timingText(task: Schedule) {
    const zone = task.timeZone && task.timeZone !== localZone() ? ` (${task.timeZone})` : "";
    switch (task.kind) {
      case "after":
      case "at":
        return t("Once, {time}", { time: dayAndTime(Date.parse(task.scheduledAt)) });
      case "every":
        return everyText(task.everySeconds);
      case "daily":
        return `${t("Every day at {time}", { time: clock(task.time) })}${zone}`;
      case "weekly": {
        const days = (task.weekdays ?? []).join();
        const text =
          days === "1,2,3,4,5"
            ? t("Every weekday at {time}", { time: clock(task.time) })
            : days === "6,7"
              ? t("Every weekend at {time}", { time: clock(task.time) })
              : days === "1,2,3,4,5,6,7"
                ? t("Every day at {time}", { time: clock(task.time) })
                : t("Every {days} at {time}", {
                    days: weekdayNames(task.weekdays ?? []),
                    time: clock(task.time),
                  });
        return `${text}${zone}`;
      }
      case "cron":
        return `${t("On the schedule {expression}", { expression: task.expression })}${zone}`;
      case "rrule":
        return t("Custom schedule");
      default:
        return "";
    }
  }
  const nextText = (task: Schedule) => {
    if (
      task.state === "overdue" ||
      (task.state === undefined &&
        task.status === "active" &&
        Date.parse(task.scheduledAt) <= Date.now())
    )
      return t("Overdue: {time}", { time: dayAndTime(Date.parse(task.scheduledAt)) });
    if (task.status === "paused") return t("Paused");
    return task.status === "active"
      ? t("Next: {time}", { time: dayAndTime(Date.parse(task.scheduledAt)) })
      : t("Finished");
  };

  // A one-time task whose time has passed has nothing to resume to, so it is not paused
  // either: it could only be deleted afterwards.
  const lateOnce = (task: Schedule) =>
    (task.kind === "at" || task.kind === "after") && Date.parse(task.scheduledAt) <= Date.now();
  const canPauseTask = (task: Schedule) =>
    (task.status === "active" || task.status === "paused") && !lateOnce(task);

  function formatCheckOutcome(result?: CheckResult) {
    if (!result) return "";
    const ms = Number.isFinite(result.durationMs) ? ` · ${result.durationMs} ms` : "";
    if (result.outcome === "noop") {
      return `${t("No action needed · 0 tokens")}${result.summary ? ` · ${result.summary}` : ""}${ms}`;
    }
    if (result.outcome === "triggered") {
      const label = result.dryRun ? t("Would wake Bot") : t("Woke Bot");
      return `${label}${result.summary ? `: ${result.summary}` : ""}${ms}`;
    }
    if (result.outcome === "busy") return t("Check is already running");
    if (result.error) return t(result.error);
    return "";
  }

  function scriptHintParts(task: Schedule) {
    if (task.mode !== "script") return [];
    const parts = [];
    if ((task.checkCount ?? 0) > 0) {
      parts.push(
        t("Checked {checked} · Woke {triggered}", {
          checked: task.checkCount,
          triggered: task.triggerCount ?? 0,
        }),
      );
    }
    if (task.pausedReason === "error_limit") {
      parts.push(t("Paused after repeated errors"));
    }
    return parts;
  }

  function timing(
    kind: string,
    at: string,
    count: string,
    unit: string,
    weekdays: number[],
    time: string,
  ): import("../../../../../client/shared/contracts/models").JsonValue {
    if (kind === "at") {
      const parsed = new Date(at);
      if (!Number.isFinite(parsed.getTime())) throw new Error("invalid date");
      return { kind, at: parsed.toISOString() };
    }
    if (kind === "every") {
      const minutes = Math.round(Number(count) * UNITS.find(([id]) => id === unit)![1]);
      if (!Number.isFinite(minutes) || minutes < 1) throw new Error("invalid interval");
      return { kind, minutes };
    }
    if (kind === "weekly" && weekdays.length === 0) throw new Error("pick a day");
    return { kind, time, timeZone: localZone(), ...(kind === "weekly" ? { weekdays } : {}) };
  }

  return {
    timing,
    timingText,
    nextText,
    canPauseTask,
    formatCheckOutcome,
    scriptHintParts,
    inAnHour,
    POLL_MS,
    PENDING_POLL_MS,
    kinds: KINDS.map(([value, label]) => ({ value, title: t(label) })),
    units: UNITS.map(([value, , label]) => ({ value, title: t(label) })),
  };
}
