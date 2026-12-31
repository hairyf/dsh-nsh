// DS-Bot e818174f1, Apache-2.0: sidebar.js, inbox-summary.js and cells.js.
import {
  cleanVoiceText,
  pendingItems,
  type Target,
  type Team,
  type InboxItem,
  type WorkDetail,
} from "../../shared/api";
import { botState, toolState } from "../../notice/shared/mark-states.js";
import { ZH } from "../../notice/shared/zh.js";
import type { SidebarProps } from "../contracts";
export type Section = NonNullable<Team["sections"]>[number];
export function sectionEntries(sections: Section[], order: Target[]) {
  const sectionSet = new Set(sections.map((sec) => sec.id));
  const ungrouped = order.filter((entry) => !entry.sectionId || !sectionSet.has(entry.sectionId));
  const entriesBySection = (() => {
    const map = new Map<string, Target[]>();
    for (const entry of order) {
      const secId = entry.sectionId;
      if (!secId || !sectionSet.has(secId)) continue;
      let list = map.get(secId);
      if (!list) {
        list = [];
        map.set(secId, list);
      }
      list.push(entry);
    }
    return map;
  })();

  return { ungrouped, entriesBySection };
}
// Meta/discovery tools of a CLI's own runtime: they search the tool catalog or
// activate deferred tools (Grok's search_tool/use_tool), and they only narrate
// the agent's plumbing, never its work on the user's behalf. Host and client use
// this one vocabulary so a demoted call cannot leak back into live status.
const META_TOOL_NAMES = Object.freeze([
  "search_tool",
  "search_tools",
  "use_tool",
  "list_tools",
  "tool_search",
  "toolsearch",
  "load_tool",
  "discover_tool",
  "discover_tools",
]);
const META_TOOL_SET = new Set(META_TOOL_NAMES);

// Bare names and the shapes ACP reports (mcp__server__tool, server__tool,
// server_tool, server:tool, server/tool) all resolve to the tool's own name.
function bareToolName(name: string) {
  const text = String(name ?? "").trim();
  if (text === "") return "";
  const withoutMcp = text.replace(/^mcp(?:__|_)/i, "");
  const parts = withoutMcp
    .split(/__|[:/]/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  let base = parts.length > 0 ? parts.at(-1)! : "";
  if (base.toLowerCase().startsWith("dsbot_") && base.toLowerCase() !== "dsbot")
    base = base.slice("dsbot_".length);
  return base;
}

function metaToolName(name: string) {
  const base = bareToolName(name).toLowerCase();
  return META_TOOL_SET.has(base) ? base : undefined;
}

// ACP carries no standard tool-name field on some calls: then only a compact
// title such as `search_tool(query: dsbot)` identifies the plumbing. Titles
// split on whitespace and punctuation; a namespace prefix may still hide the
// tool behind its server token, so that one leading prefix is stripped too.
function metaToolTextName(text: string) {
  let value = String(text ?? "").trim();
  if (value === "") return undefined;
  value = value.replace(/^mcp(?:__|_)/i, "");
  const prefixed = /^([^\s:()[\]]+?)(?:__|:|\/)/.exec(value);
  if (prefixed !== null) {
    const prefixName = metaToolName(prefixed[1]);
    if (prefixName !== undefined) return prefixName;
    value = value.slice(prefixed[0].length).trim();
  }
  const [first = ""] = value.split(/[\s:()[\]]+/);
  return metaToolName(first);
}

const minutesLabel = (at: number | undefined, now: number) => {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return "";
  const minutes = Math.floor((now - at!) / 60000);
  if (minutes < 1) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours === 0 ? `${minutes}m` : rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
};
export function rowStatus(s: SidebarProps, target: Target, unread: boolean, now: number) {
  const t = (key: string, values?: { name: string }) => {
    const label = s.t(ZH[key] ?? key, key);
    return values ? label.replace("{name}", values.name) : label;
  };
  const secretRequestOf = (roster: Team, item: InboxItem) =>
    (roster.secretRequests?.[item.botId ?? ""] ?? []).find((request) => request.id === item.ref);
  const isInboxOnlySecret = (roster: Team, item: InboxItem) =>
    item.kind === "secret" && secretRequestOf(roster, item)?.roomId !== undefined;

  // An item stops the chat it was asked in until the user answers; one from a background
  // task, a proposal or something to fix does not stop the chat itself.
  const blocks = (item: InboxItem) => item.group === "decide" && item.taskId === undefined;

  /**
   * What waits in one chat, for the sidebar's marks: in a Bot's own chat (`botId`) or in
   * a group chat (`roomId`). `blocking` is the first item that stops it, `deferred` the
   * first that does not; the host's order puts the longest wait first.
   */
  function waitsOf(roster: Team, { botId, roomId }: { botId?: string; roomId?: string }) {
    const items = pendingItems(roster).filter((item) => {
      if (roomId !== undefined) return item.roomId === roomId;
      if (item.roomId !== undefined || item.botId !== botId) return false;
      return !isInboxOnlySecret(roster, item);
    });
    return {
      blocking: items.find(blocks),
      deferred: items.find((item) => !blocks(item)),
      any: items.length > 0,
    };
  }

  const LINES: Record<string, string> = {
    approval: "Waiting for your approval",
    computer: "Waiting for your approval",
    secret: "Waiting for your approval",
    connector: "Waiting for your approval",
    mail: "Waiting for your approval",
    learning: "Waiting for your approval",
    question: "Waiting for your answer",
    view: "Waiting for your answer",
    paused: "Paused",
    "room-paused": "Paused",
  };

  /** The row's line for an item that waits, or null. */
  const waitLineOf = (item?: InboxItem) =>
    item === undefined
      ? null
      : t(LINES[item.kind] ?? (item.group === "fix" ? "Needs a fix" : "Waiting for you"));

  const TOOL_PHRASES: [RegExp, string][] = [
    [/^cua(_driver_native__|_run_code|$)|^computer_/, "Using the computer"],
    [/web_?search|search_?web/i, "Searching online"],
    [/fetch|browse|browser|web/i, "Reading a page"],
    [/shell|bash|pwsh|powershell|exec|command|terminal/i, "Running shell commands"],
    [/^(read|view|cat)\b|read_/i, "Opening a file"],
    [/grep|glob|list_dir|^ls$|find|search/i, "Looking through files"],
    [/write|edit|patch|apply|replace/i, "Writing changes"],
    [/image|photo|draw/i, "Working on an image"],
  ];
  const GROUP_PHRASES: Record<string, string> = {
    create_group: "Creating a group",
    update_group: "Updating the group",
    delete_group: "Deleting the group",
    post_to_group: "Posting in the group",
  };
  function toolActivity(
    name: string,
    arg: (key: string) => string | undefined,
    findBot: (id?: string) => { name: string } | undefined,
    self?: { name: string },
  ) {
    switch (name) {
      case "ask_user":
        return null;
      case "request_secret":
        return null;
      case "capabilities":
        return { label: t("Preparing tools"), state: "working" };
      case "list_secrets":
        return { label: t("Checking the keys"), state: "searching" };
      case "ask_user_question":
        return { label: t("Waiting for your answer"), state: "alert" };
      case "group_relay":
        return { relay: true, state: "orbit" };
      case "message_bot":
      case "delegate_work": {
        const target = findBot(arg("to"));
        return {
          label: target
            ? t("Delegating to {name}", { name: target.name })
            : t("Delegating to another Bot"),
          state: "sending",
        };
      }
      case "ask_back":
        return { label: t("Asking a teammate"), state: "sending" };
      case "answer_work":
        return { label: t("Answering a teammate"), state: "sending" };
      case "cancel_work": {
        const target = findBot(arg("target"));
        return {
          label: target
            ? t("Cancelling work for {name}", { name: target.name })
            : t("Cancelling delegated work"),
          state: "sending",
        };
      }
      case "note_bot": {
        const target = findBot(arg("to"));
        return {
          label: target
            ? t("Leaving a note for {name}", { name: target.name })
            : t("Leaving a note"),
          state: "sending",
        };
      }
      case "stop_bot": {
        const target = findBot(arg("bot"));
        return {
          label: target ? t("Stopping {name}", { name: target.name }) : t("Stopping another Bot"),
          state: "sending",
        };
      }
      case "create_bot":
        return {
          label: t("Creating {name}", { name: arg("name") ?? t("a Bot") }),
          state: "sending",
        };
      case "update_bot": {
        const target =
          findBot(arg("name")) ?? findBot(arg("bot")) ?? (arg("bot") ? undefined : self);
        return {
          label: t("Updating {name}", { name: target?.name ?? t("a Bot") }),
          state: "sending",
        };
      }
      case "list_bots":
        return { label: t("Checking the team"), state: "searching" };
      case "read_group_chat":
        return {
          label: t("Reading {name}", { name: arg("group") ?? t("a group chat") }),
          state: "searching",
        };
      case "read_own_chat":
        return { label: t("Looking back through the chat"), state: "searching" };
      case "bot_remember":
      case "remember":
        return { label: t("Saving to memory"), state: "working" };
      case "bot_forget":
      case "forget":
        return { label: t("Updating memory"), state: "working" };
      case "bot_recall":
      case "recall":
        return { label: t("Checking memory"), state: "searching" };
      default:
        if (GROUP_PHRASES[name]) return { label: t(GROUP_PHRASES[name]), state: "sending" };
        const phrase = TOOL_PHRASES.find(([pattern]) => pattern.test(name))?.[1];
        return { label: phrase ? t(phrase) : null, state: toolState(name) };
    }
  }

  function workPhrase(doing: WorkDetail | string) {
    const { tool, said, note, target, switching, folder } =
      typeof doing === "string" ? { tool: doing } : (doing ?? {});
    if (switching)
      return folder === true ? t("Switching working folder") : t("Moving to a fresh conversation");
    const safeNote =
      typeof note === "string" && metaToolTextName(note.trim()) !== undefined ? undefined : note;
    const own = (said || safeNote)?.replace(/[\s.。…]+$/u, "");
    if (own) return own;
    if (!tool) return t("Thinking about it");
    const label =
      toolActivity(
        tool,
        () => undefined,
        () => undefined,
      )?.label ?? t("On it");
    return target ? `${label} · ${target}` : label;
  }

  const doingOf = ({ tool, said, note, target, switching, since }: WorkDetail) => ({
    tool,
    said,
    note,
    target,
    switching,
    since,
  });
  const workLine = (lead: string, doing: WorkDetail, more: number) =>
    `${lead} · ${workPhrase(doing)}…${more > 0 ? ` +${more}` : ""}`;
  // The row already names the Bot; its own-chat preview is just what it is doing.
  const doingLine = (doing: WorkDetail) => `${workPhrase(doing)}…`;

  const roster = s.team,
    id = target.id,
    rooms = roster?.work?.rooms ?? {};
  const preview = cleanVoiceText(target.preview || roster?.botTails?.[id]?.preview || "", true)
    .replace(/\s+/g, " ")
    .trim();
  const normal = { preview, alert: false, waiting: false, state: "idle", time: "" };
  if (!roster) return normal;
  if (target.kind === "room") {
    const waits = waitsOf(roster, { roomId: id });
    const waitLine = waitLineOf(waits.blocking ?? waits.deferred);
    const members = (rooms[id] ?? [])
      .filter((entry) => entry.botId !== undefined)
      .map((entry) => ({ id: entry.botId, ...doingOf(entry) }));

    const first = roster.bots.find((bot) => bot.id === members[0]?.id);
    const workingLine = first ? workLine(first.name, members[0], members.length - 1) : null;
    return {
      ...normal,
      preview: waitLine || workingLine || preview,
      alert: waits.any,
      waiting: waits.any,
    };
  }
  if (target.kind === "agent") {
    const work = roster.work?.agents?.[target.sessionId ?? id] ?? roster.work?.agents?.[id];
    return { ...normal, preview: work ? doingLine(work) : preview };
  }
  const asks = waitsOf(roster, { botId: id }),
    doing = roster.activity?.[id],
    work = roster.work?.bots?.[id];
  const activeRun = !!work && !work.roomId;
  const groups = Object.entries(rooms).flatMap(([roomId, entries]) =>
    entries.filter((entry) => entry.botId === id).map((entry) => ({ roomId, ...doingOf(entry) })),
  );

  const away = !activeRun && groups.length > 0;
  const dmDoing = asks.blocking ? "alert" : doing === "alert" ? undefined : doing;
  const markAlert =
    Boolean(asks.blocking) || (asks.deferred !== undefined && asks.deferred.kind !== "blocked");
  const state = botState(activeRun || away, dmDoing, markAlert, {
    failed: !!target.blocked,
    background: false,
    replied: unread,
  });

  const waitLine = waitLineOf(asks.blocking),
    deferredWaitLine = waitLineOf(asks.deferred);
  const runningLine = activeRun && !asks.blocking ? doingLine(work) : "";
  const awayLine = away
    ? workLine(
        roster.rooms?.find((r) => r.id === groups[0].roomId)?.name ?? t("a group chat"),
        groups[0],
        groups.length - 1,
      )
    : "";
  const waiting = roster.work?.waiting?.[id] as
    | { waits?: { to?: string; room?: string; at?: number }[] }
    | undefined;
  const waitFacts = waiting?.waits ?? [];
  const names = waitFacts
    .map(
      (w) =>
        roster.bots.find((b) => b.id === w.to)?.name ??
        roster.rooms?.find((r) => r.id === w.room)?.name,
    )
    .filter(Boolean)
    .join(s.t("、", ", "));
  const waitsFor = names ? t("Waiting for {names} to hand back").replace("{names}", names) : "";
  const askTime = minutesLabel((asks.blocking ?? asks.deferred)?.at, now);
  const awayTime = away ? minutesLabel(groups[0].since, now) : "";
  const waitsTime = minutesLabel(Math.min(...waitFacts.map((f) => f.at ?? Infinity)), now);
  return {
    state,
    alert: asks.any,
    waiting: !!(waitLine || (!runningLine && !awayLine && deferredWaitLine)),
    preview: waitLine || runningLine || awayLine || deferredWaitLine || waitsFor || preview,
    time: waitLine
      ? askTime
      : runningLine
        ? ""
        : awayLine
          ? awayTime
          : deferredWaitLine
            ? askTime
            : waitsFor
              ? waitsTime
              : "",
  };
}
