import { DialogNotice } from "../../ui/notice-toast";
// SPDX-FileCopyrightText: 2026 DeepSeek
// SPDX-License-Identifier: MIT
// dsh-go: session_search.dart / session_search_page.dart. Command: NSH gallery CommandDemo.
import { modalEscape } from "../../../components/native/modal-escape";
import { batch, computed, effect, linkedSignal, Text, untracked, View } from "nsh";
import { Dialog } from "../../../components/native/dialog";
import { Command, type CommandItem } from "nsh/base";
import { backdrop, Button, colors, commandClasses, CommandEmpty, CommandHeading, Icon } from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import type {
  SessionSearchHit as Hit,
  SessionSummary,
  WorkspaceRecord,
} from "../../../shared/domain-types";
import type { Navigation } from "../../types/navigation";
import { sshKey, workspaceLabel } from "../../../shared/ssh-workspace";
import { fold } from "../chat/message-search";
import { searchTarget, type SearchTarget } from "./search-target";

type Page = {
  status: "idle" | "pending" | "ready" | "failed" | "unsupported" | "retired";
  items?: Hit[];
  hasMore?: boolean;
  indexing?: boolean;
  key?: string;
};
type Archive = { session: SessionSummary; canDelete: boolean; owner: string; target: SearchTarget };
type Result = { session: SessionSummary; hit?: Hit; folder?: string };

function folderLabel(cwd: string | null) {
  if (!cwd) return undefined;
  const path = cwd.replace(/[/\\]+$/, "");
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1) || "/";
}

function ranges(text: string, terms: string[]) {
  const folded = fold(text);
  const found: { start: number; end: number }[] = [];
  for (const term of terms) {
    for (let i = folded.indexOf(term); i !== -1; i = folded.indexOf(term, i + term.length)) {
      found.push({ start: i, end: i + term.length });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: typeof found = [];
  for (const range of found) {
    const previous = merged[merged.length - 1];
    if (previous && previous.end >= range.start) previous.end = Math.max(previous.end, range.end);
    else merged.push(range);
  }
  return merged;
}

function spans(text: string, terms: string[], excerpt: boolean) {
  const matches = ranges(text, terms);
  const parts: { text: string; hit: boolean }[] = [];
  let start = 0;
  if (excerpt && matches.length && matches[0].start > 15) {
    const first = matches[0].start;
    start = first - 14;
    if (text.charCodeAt(start) >= 0xdc00 && text.charCodeAt(start) <= 0xdfff) start--;
    const space = text.indexOf(" ", start);
    if (space >= 0 && space - start <= 8 && space < first - 1) start = space + 1;
    parts.push({ text: "…", hit: false });
  }
  for (const match of matches) {
    if (start < match.start) parts.push({ text: text.slice(start, match.start), hit: false });
    parts.push({ text: text.slice(match.start, match.end), hit: true });
    start = match.end;
  }
  if (start < text.length) parts.push({ text: text.slice(start), hit: false });
  return parts;
}

function dateLabel(updated: number, zh: boolean) {
  const now = new Date(), date = new Date(updated);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (day(now) - day(date)) / 86400000;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (diff <= 0) return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (diff === 1) return zh ? "昨天" : "Yesterday";
  const year = date.getFullYear(), month = date.getMonth() + 1, n = date.getDate();
  if (year !== now.getFullYear()) return `${year}/${month}/${n}`;
  return zh ? `${month}月${n}日` : `${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[month - 1]} ${n}`;
}

function inventory(rows: SessionSummary[], workspaces: WorkspaceRecord[]) {
  const remote = new Map<string, string>();
  for (const ws of workspaces) {
    const key = sshKey(ws.path);
    if (!key) continue;
    const name = workspaceLabel(ws);
    remote.set(ws.id, name);
    remote.set(key, name);
  }
  const labels = rows.map((s) => {
    const key = sshKey(s.cwd);
    return (
      remote.get(s.workspaceId ?? "") ?? (key ? (remote.get(key) ?? "SSH") : folderLabel(s.cwd))
    );
  });
  const folders = new Set(labels).size > 1;
  return rows.map((session, index) => {
    const folder = folders ? labels[index] : undefined;
    return { session, folder, haystack: fold(`${session.title.trim()}\n${folder ?? ""}`) };
  });
}

function derive(rows: ReturnType<typeof inventory>, terms: string[], hits: Hit[], archivedOnly: boolean) {
  const out = new Map<string, Result>();
  if (!terms.length && !archivedOnly) return out;
  if (!terms.length) {
    const archived = rows.filter(r => r.session.archived);
    const showFolders = new Set(archived.map((r) => r.folder)).size > 1;
    for (const { session, folder } of archived)
      out.set(session.id, { session, folder: showFolders ? folder : undefined });
    return out;
  }
  const snippets = new Map<string, Hit>();
  for (const hit of hits) if (!snippets.has(hit.sessionId)) snippets.set(hit.sessionId, hit);
  for (const archived of archivedOnly ? [true] : [false, true]) {
    const section = rows.filter((r) => r.session.archived === archived);
    const local = section.filter((r) => terms.every((term) => r.haystack.includes(term)));
    local.sort(
      ({ session: a }, { session: b }) =>
        b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    for (const { session, folder } of local)
      out.set(session.id, { session, folder, hit: snippets.get(session.id) });
    if (!snippets.size) continue;
    const byId = new Map(section.map((r) => [r.session.id, r]));
    for (const [id, hit] of snippets) {
      const row = byId.get(id);
      if (row && !out.has(id)) out.set(id, { session: row.session, folder: row.folder, hit });
    }
  }
  return out;
}

function Highlighted(p: { text: string; terms: string[]; title?: boolean; muted?: boolean; excerpt?: boolean }) {
  const parts = computed(() => spans(p.text, p.terms, !!p.excerpt));
  return <Text style={{ flexShrink: 1, fontSize: p.title ? 15 : p.excerpt ? 13 : 12, lineHeight: p.title ? 21 : 18,
    numberOfLines: p.excerpt ? 2 : 1, color: p.title && !p.muted ? colors.text : colors.muted }}>
    <Each of={parts()} key="index">{part => <Text style={part().hit ? { fontWeight: "700", color: colors.text } : {}}>{part().text}</Text>}</Each>
  </Text>;
}

function SearchResultTile(p: {
  result?: Result;
  title: string;
  terms: string[];
  zh: boolean;
  current: boolean;
}) {
  return (
    <View
      testID={`session-search-result-${p.result?.session.id}`}
      style={{ gap: 3, paddingHorizontal: 12, paddingVertical: 10 }}
    >
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Highlighted text={p.title} terms={p.terms} title muted={p.result?.session.archived} />
        </View>
        <If when={p.result?.session.state === "running"}>
          <View
            accessibilityLabel={p.zh ? "正在运行" : "Running"}
            style={{ backgroundColor: colors.text, width: 7, height: 7, borderRadius: 4 }}
          />
        </If>
        <If when={p.current}>
          <Icon name="check" size={14} tint={colors.text} />
        </If>
        <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: colors.faint }}>
          {p.result ? dateLabel(p.result.session.updatedAt, p.zh) : ""}
        </Text>
        <View class="opacity-0 group-focus:opacity-100">
          <Icon name="enter" size={14} tint={colors.muted} />
        </View>
      </View>
      <If when={!!p.result?.folder}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Icon name="folder" size={13} tint={colors.muted} />
          <Highlighted text={p.result?.folder ?? ""} terms={p.terms} />
        </View>
      </If>
      <If when={!!p.result?.hit?.snippet}>
        <Highlighted text={p.result?.hit?.snippet ?? ""} terms={p.terms} excerpt />
      </If>
    </View>
  );
}

export function SessionSearch(p: { store: DshStore; open: boolean; close: () => void; navigate: Navigation; archivedOnly?: boolean }) {
  const s = p.store;
  const zh = () => s.settings().lang === "zh-CN";
  const t = (cn: string, en: string) => (zh() ? cn : en);
  const connected = s.engineReady;
  const owner = computed(() =>
    connected() ? JSON.stringify([s.deviceScope(), s.runtime().dshPid]) : "",
  );
  const pending = searchTarget(s);
  effect(() => {
    owner();
    s.activeSessionId();
    const target = pending();
    if (!target) return;
    // Retire a pending jump when leaving this device, conversation or mode.
    return () =>
      queueMicrotask(() => {
        if (pending() === target) pending.set(undefined);
      });
  });
  const query = linkedSignal((): string => {
    void p.open;
    return "";
  });
  const retry = linkedSignal((): number => {
    void p.open;
    return 0;
  });
  const listError = linkedSignal((): boolean => {
    void p.open;
    return false;
  });
  const titlesOnly = linkedSignal((): boolean => {
    owner();
    return false;
  });
  const archive = linkedSignal((): Archive | null => {
    owner();
    void p.open;
    return null;
  });
  const confirming = linkedSignal((): boolean => {
    archive();
    return false;
  });
  const terms = computed(() => [...new Set(fold(query()).split(/\s+/).filter(Boolean))]);
  // Unlike local matching, the Host distinguishes width and repeated words.
  const key = computed(() => query().trim().toLowerCase().replace(/\s+/g, " "));
  const page = linkedSignal((): Page => {
    retry();
    if (!p.open || !owner() || !key()) return { status: "idle" };
    if (titlesOnly()) return { status: "unsupported" };
    return { status: untracked(query).trim().length > 500 ? "ready" : "pending" };
  });
  const rows = computed(() => {
    if (!p.open) return [];
    const all = s.sessions();
    const titles = connected() ? s.call<{ titles: [string, string][] }>("sessions/search", { inventory: true })?.titles : undefined;
    if (!titles) return all;
    // A placeholder in the drawer is not a searchable Host title.
    const allowed = new Map(titles);
    return all.filter(row => row.backend !== "dsh" || allowed.has(row.id))
      .map(row => row.backend === "dsh" ? { ...row, title: allowed.get(row.id)! } : row);
  });
  const index = computed(() => inventory(rows(), s.workspaces()));
  const results = computed(() => derive(index(), terms(), page().key === key() ? page().items ?? [] : [], !!p.archivedOnly));
  const title = (row: SessionSummary) => row.title.trim() || t("未命名对话", "Untitled chat");
  const items = computed<CommandItem[]>(() => [...results().values()].map(({ session }) => ({
    id: session.id, label: title(session), disabled: !connected(), checked: session.id === s.activeSessionId(),
    group: session.archived ? t("已归档", "Archived") : null,
  })));
  const refresh = () => listError.set(!s.reloadSessions() && !s.sessions().length);
  const back = () => {
    if (confirming()) confirming.set(false);
    else if (archive()) archive.set(null);
    else p.close();
  };
  modalEscape(() => p.open, back, true);
  effect(() => {
    if (!p.open) return;
    const timer = connected() ? setTimeout(refresh, 0) : undefined;
    return () => { if (timer !== undefined) clearTimeout(timer); };
  });
  let lastRetry = 0;
  effect(() => {
    const host = owner(), phrase = key(), attempt = retry();
    const force = attempt > lastRetry;
    lastRetry = attempt;
    if (!p.open || !host || !phrase || titlesOnly()) return;
    const text = untracked(query).trim();
    if (text.length > 500) return;
    let id = "", retired = false;
    let delay = 500;
    function poll() {
      if (retired) return;
      const next = s.call<Page>("sessions/searchPoll", { id });
      if (next?.status === "pending") { timer = setTimeout(poll, 80); return; }
      id = "";
      if (next?.indexing) {
        page.set({ ...next, key: phrase, status: "pending" });
        timer = setTimeout(() => search(true), delay);
        delay = Math.min(delay * 2, 5000);
        return;
      }
      if (next?.status === "unsupported") titlesOnly.set(true);
      page.set(!next || next.status === "retired" ? { status: "failed" } : { ...next, key: phrase });
    }
    function search(continuation: boolean) {
      if (retired) return;
      const job = s.call<{ id: string }>("sessions/search", {
        query: text,
        han: /\p{Script=Han}/u.test(text),
        continuation,
      });
      if (!job) { page.set({ status: "failed" }); return; }
      id = job.id;
      poll();
    }
    let timer = setTimeout(() => search(false), force ? 0 : 250);
    return () => {
      retired = true;
      clearTimeout(timer);
      if (id) s.call("sessions/searchCancel", { id });
    };
  });

  function open(target: SearchTarget) {
    batch(() => {
      p.close();
      s.selectSession(target.sessionId);
      pending.set(target);
      p.navigate("chats");
    });
  }
  function select(id: string) {
    if (!connected()) return;
    const row = results().get(id);
    if (!row) return;
    const target = { sessionId: id, query: query().trim(), hit: row.hit };
    if (!row.session.archived) {
      open(target);
      return;
    }
    const grant = s.call<{ canDelete: boolean; owner: string }>("sessions/searchArchive", {
      sessionId: id,
    });
    if (grant) archive.set({ session: row.session, target, ...grant });
  }
  function restore() {
    if (!connected()) return;
    const archived = archive();
    if (!archived) return;
    if (
      !s.call("sessions/archive", {
        sessionId: archived.session.id,
        value: false,
        owner: archived.owner,
      })
    )
      return;
    s.reloadSessions();
    open(archived.target);
  }
  function remove() {
    const target = archive();
    if (!target?.canDelete) return;
    if (!confirming()) { confirming.set(true); return; }
    const id = target.session.id;
    confirming.set(false); archive.set(null);
    if (!s.call("sessions/delete", { sessionIds: [id], owner: target.owner })) return;
    if (s.activeSessionId() === id) s.newDraftHere(target.session.cwd);
    s.reloadSessions();
  }

  const empty = () => {
    if (!connected() && !rows().length) return t("引擎未运行，连接后即可搜索对话", "Engine not running. Connect to search chats.");
    if (listError()) return t("对话加载失败", "Couldn’t load chats");
    if (page().indexing) return t("正在为会话建立索引…", "Indexing sessions…");
    if (!key()) {
      if (p.archivedOnly) return t("暂无已归档的对话", "No archived chats yet");
      return titlesOnly() ? t("按标题查找，含已归档的对话", "Search titles, including archived chats")
        : t("按标题和内容查找，含已归档的对话", "Search titles and content, including archived chats");
    }
    return t("没有相关对话。换个关键词，或用空格分开多个词", "No matching chats. Try another keyword, or separate words with spaces.");
  };
  const footer = () => {
    if (listError()) return "";
    switch (page().status) {
      case "pending": return t("正在搜索消息内容…", "Searching message content…");
      case "failed": return t("内容搜索失败，仅显示标题匹配", "Couldn’t search content. Showing title matches only.");
      case "unsupported": return t("这台主机仅支持按标题搜索", "This host only supports title search");
      case "ready": if (page().hasMore) return t("内容匹配仅列出最相关的 20 个对话", "Content search shows the 20 most relevant chats");
    }
    return "";
  };
  const hint = () => p.archivedOnly ? t("搜索已归档的对话", "Search archived chats") : t("搜索这台电脑上的对话", "Search chats on this computer");
  return <Dialog open={p.open} animation="fade" closeOnEscape={false} closeOnBackdropPress={false} closeOnSwipe={false} onCancel={back}
    backdropStyle={backdrop()} style={{ marginHorizontal: "auto", marginTop: "12%", width: 620, maxWidth: "92%", maxHeight: "74%" }}>
    <If when={!!archive()} else={
      <Command items={items()} query={query()} onQueryChange={e => query.set(e.query)} filterable={false} autoFocus
        placeholder={hint()} accessibilityLabel={hint()} loading={page().status === "pending" && !listError()}
        onCancel={p.close} onSelect={({ id }) => select(id)} class={commandClasses.root}
        searchBarClass={commandClasses.searchBar} searchClass={commandClasses.search} listClass={`${commandClasses.list} max-h-96`}
        groupClass={commandClasses.group} separatorClass={commandClasses.separator} itemClass={`${commandClasses.item} checked:bg-hover`}
        searchPrefix={<Icon name="search" size={16} tint={colors.muted} />}
        searchSuffix={<If when={!!query()}><Button size="small" variant="ghost" label={t("清空", "Clear")} onPress={() => query.set("")} /></If>}
        empty={<CommandEmpty label={empty()} />} renderGroup={group => <CommandHeading group={group} />}
        renderItem={entry => <SearchResultTile result={results().get(entry.id)} title={entry.label} terms={terms()} zh={zh()} current={entry.checked} />}
        footer={<If when={!!footer() || listError()}>
          <View class="flex-row items-center gap-2 border-t border-border px-3 py-2">
            <Text style={{ flex: 1, color: colors.muted, fontSize: 12 }}>{footer()}</Text>
            <If when={listError() || page().status === "failed"}>
              <Button variant="ghost" size="small" label={t("重试", "Retry")} onPress={() => listError() ? refresh() : retry.update(n => n + 1)} />
            </If>
          </View>
        </If>} />
    }>
      <View class={commandClasses.root} style={{ padding: 18, gap: 14 }}>
        <Text style={{ fontSize: 16, fontWeight: "600", color: colors.text, numberOfLines: 2 }}>{archive() ? title(archive()!.session) : ""}</Text>
        <Text style={{ fontSize: 14, lineHeight: 20, color: colors.muted }}>{confirming()
          ? t("永久删除这条对话及它启动的子代理对话？此操作无法撤销。", "Permanently delete this chat and its subagent chats? This can’t be undone.")
          : t("已归档的对话需先恢复，才能打开", "Restore this archived chat to open it")}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <If when={!!archive()?.canDelete}><Button variant={confirming() ? "danger" : "ghost"} label={t("永久删除", "Delete permanently")} onPress={remove} /></If>
          <View style={{ flex: 1 }} />
          <Button label={t("取消", "Cancel")} variant="secondary" onPress={back} />
          <If when={!confirming()}><Button label={t("恢复并打开", "Restore and open")} onPress={restore} /></If>
        </View>
      </View>
    </If>
    <If when={p.open}><DialogNotice /></If>
  </Dialog>;
}
