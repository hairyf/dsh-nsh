import { computed, linkedSignal, openUrl, signal, Text, View, WebView, type WebViewNavigation, type WebViewRef } from "nsh";
import { Command, Input, type CommandItem } from "nsh/base";
import { alpha, Button, colors, fieldText, Icon, type IconName, RoundButton } from "../../../../components/gallery-ui";
import { CommandEmpty, CommandRow } from "../../../../components/gallery-ui/command";
import type { WorkspaceTab } from "../../layout/detail-layout";
import { body, Empty, note, row, type DetailData } from "./parts";

export type LaunchTab = WorkspaceTab;

type Option = CommandItem & { tab: LaunchTab; icon: IconName; note?: string };

// No requests while typing. Only an explicit choice opens a URL or sends a web search.
function destination(input: string) {
  const text = input.trim();
  if (!text) return "";
  const local = /^(?:localhost|127\.0\.0\.1)(?=[:/?#]|$)/i.test(text);
  const domain = /^[\w-]+(?:\.[\w-]+)+(?=[:/?#]|$)/.test(text);
  let raw = text;
  if (local || domain) raw = `${local ? "http" : "https"}://${text}`;
  else if (!/^[a-z][\w+.-]*:/i.test(text)) return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
  if (!/^https?:\/\//i.test(raw)) return "";
  const url = URL.parse(raw);
  return url && url.hostname && !url.username && !url.password ? url.href : "";
}

export function Launcher(p: { model: DetailData; open: (tab: LaunchTab) => void; browse: (url: string) => void }) {
  const { t, store, data } = p.model;
  const query = signal("");
  const hint = () => t("搜索或输入网址", "Search or enter URL");
  const options = computed(() => {
    const agents = store.transcript().subagents;
    const jobs = store.transcript().jobs;
    const calls = data().dispatches;
    const all = t("查看全部", "See all");
    const items: Option[] = [];
    function add(tab: LaunchTab, icon: IconName, label: string, note?: string, id: string = tab) {
      items.push({ id, tab, label, icon, note, keywords: [tab] });
    }
    add("changes", "diff", t("审查改动", "Review"));
    add("files", "file", t("打开文件", "Open File"));
    add("terminal", "terminal", t("终端", "Terminal"));
    add("browser", "link", t("浏览器", "Browser"));
    add("side", "chat", t("旁问草稿", "Side question draft"));
    add("plugins", "components", t("插件", "Plugins"));
    add("trajectory", "merge", t("轨迹", "Trace"));
    add("progress", "lists", t("进度", "Progress"));
    add("context", "layers", t("上下文", "Context"));
    add("subagents", "person", `${t("子代理", "Subagents")} (${agents.length || calls.length})`, all);
    for (const agent of agents.slice(-3).reverse()) add("subagents", "person", agent.role || agent.id, agent.status, `agent:${agent.id}`);
    if (!agents.length) for (const call of calls.slice(-3).reverse()) add("subagents", "person", call.summary || call.name, call.status, `call:${call.callSeq}-${call.callId}`);
    add("jobs", "clock", `${t("后台任务", "Background tasks")} (${jobs.length})`, all);
    for (const job of [...jobs].sort((a, b) => b.startedAt - a.startedAt).slice(0, 3)) {
      add("jobs", "terminal", job.command, job.status, `job:${job.id}`);
    }
    const text = query().trim();
    if (text && destination(text)) add("browser", "search", text, t("在浏览器中打开", "Open in browser"), "navigate");
    return items;
  });
  const option = (id: string) => options().find(item => item.id === id);
  return <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 24, alignItems: "center" }}>
    <Command autoFocus style={{ flex: 1, width: "100%", maxWidth: 560 }} items={options()} accessibilityLabel={hint()}
      testID="workspace-launcher" placeholder={hint()} query={query()} onQueryChange={e => query.set(e.query)}
      searchPrefix={<Icon name="search" size={17} tint={colors.muted} />}
      searchBarStyle={{ ...row, paddingHorizontal: 13, height: 40, borderWidth: 1, borderRadius: 11,
        borderColor: alpha(colors.text, .12), backgroundColor: colors.surface, marginBottom: 14 }}
      searchStyle={{ ...fieldText({ inWell: true }), flex: 1 }} listStyle={{ flex: 1 }}
      empty={<CommandEmpty label={t("请输入有效的 HTTP 或 HTTPS 网址", "Enter a valid HTTP or HTTPS URL")} />}
      itemClass="rounded-[8px] hover:bg-hover focus:bg-hover active:opacity-70"
      renderItem={entry => <CommandRow entry={entry} icon={option(entry.id)?.icon} note={option(entry.id)?.note} />}
      onSelect={({ id }) => {
        const item = option(id);
        if (id === "navigate") {
          const url = destination(query());
          if (url) p.browse(url);
        } else if (item) p.open(item.tab);
      }} />
  </View>;
}

export function BrowserTab(p: { model: DetailData; url: string; title: (title: string) => void }) {
  const { t } = p.model;
  const src = linkedSignal(() => destination(p.url));
  const address = linkedSignal(() => src());
  const state = signal<WebViewNavigation | null>(null);
  const error = signal("");
  const available = signal<boolean | null>(null);
  void WebView.available().then(available.set, () => available.set(false));
  let page: WebViewRef | undefined;
  const hint = () => t("搜索或输入网址", "Search or enter URL");
  function navigate(text: string) {
    const url = destination(text);
    if (!url) return error.set(t("请输入有效的 HTTP 或 HTTPS 网址", "Enter a valid HTTP or HTTPS URL"));
    error.set("");
    address.set(url);
    if (!page) src.set(url);
    else page.load({ src: url });
  }
  function changed(event: WebViewNavigation) {
    const previous = state()?.url;
    state.set(event);
    if (!/^https?:\/\//i.test(event.url)) return;
    if (event.url !== previous) address.set(event.url);
    p.title(event.title || URL.parse(event.url)?.hostname || t("浏览器", "Browser"));
  }
  async function external() {
    const url = destination(address());
    if (!url) return;
    const opened = await openUrl(url).then(result => result.opened, () => false);
    if (!opened) error.set(t("无法打开外部浏览器", "Could not open external browser"));
  }
  return <View style={{ flex: 1 }}>
    <View style={{ ...row, gap: 5, padding: 8 }}>
      <RoundButton size={26} variant="secondary" icon="back" label={t("后退", "Back")} disabled={!state()?.canGoBack} onPress={() => page?.goBack()} />
      <RoundButton size={26} variant="secondary" icon="chevron" label={t("前进", "Forward")} disabled={!state()?.canGoForward} onPress={() => page?.goForward()} />
      <RoundButton size={26} variant="secondary" icon={state()?.loading ? "close" : "undo"} disabled={!src()}
        label={state()?.loading ? t("停止", "Stop") : t("刷新", "Reload")} onPress={() => state()?.loading ? page?.stopLoading() : page?.reload()} />
      <Input value={address()} accessibilityLabel={hint()} placeholder={hint()} autoCorrect={false} autoCapitalize="none"
        style={{ ...fieldText({ inWell: true }), flex: 1, minWidth: 0, height: 30, paddingHorizontal: 9, borderRadius: 8, backgroundColor: alpha(colors.text, .05) }}
        selectTextOnFocus onChange={e => address.set(e.value)} onSubmit={e => navigate(e.text)} />
      <RoundButton size={26} icon="arrow-right" label={t("前往", "Go")} disabled={!address().trim()} onPress={() => navigate(address())} />
      <RoundButton size={26} variant="secondary" icon="external" label={t("在外部浏览器打开", "Open externally")} disabled={!destination(address())} onPress={external} />
    </View>
    <If when={error()}><Text style={{ ...note(), padding: 10, userSelect: "text" }}>{error()}</Text></If>
    <If when={available() === false}><Empty icon="link" title={t("内嵌浏览器不可用", "Embedded browser unavailable")} /></If>
    <If when={available() && !src()}><Empty icon="search" title={hint()} /></If>
    <If when={available() && src()}>
      <WebView ref={page} src={src()} style={{ flex: 1 }} onNavigationStateChange={changed}
        onLoadStart={() => error.set("")} onError={e => error.set(e.code === "ERR_ACCESS_DENIED"
          ? t("此站点不在内嵌浏览器允许的范围内。", "This site is not allowed in the embedded browser.") : e.message)} />
    </If>
  </View>;
}

export function SideTab(p: { model: DetailData }) {
  const { t, store } = p.model;
  const draft = linkedSignal(() => { store.draftGeneration(); return ""; });
  const label = () => t("旁问草稿", "Side question draft");
  // The current bridge explicitly returns btw/unsupported. Do not submit a normal turn instead.
  function append() {
    const text = draft().trim();
    if (!text) return;
    store.draft.set([store.draft(), text].filter(Boolean).join("\n\n"));
    draft.set("");
  }
  return <View style={{ padding: 20, gap: 12 }}>
    <Text style={{ ...body(), fontWeight: "600" }}>{label()}</Text>
    <Text style={note()}>{t("当前连接不支持独立旁问。可将问题添加到主对话草稿，不会自动发送。", "This connection doesn’t support separate side questions. Add your question to the main chat draft without sending it.")}</Text>
    <Input multiline value={draft()} placeholder={t("输入问题…", "Write a question…")} accessibilityLabel={label()} onChange={e => draft.set(e.value)}
      style={{ ...fieldText({ inWell: true }), height: 110, padding: 12, borderRadius: 12, backgroundColor: alpha(colors.text, .05) }} />
    <Button disabled={!draft().trim()} label={t("添加到主对话草稿", "Add to main chat draft")} onPress={append} />
  </View>;
}
