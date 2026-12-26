import { AgentStatus } from './agent-status';
import { computed, linkedSignal, openUrl, signal, Text, View, WebView, type WebViewNavigation, type WebViewRef } from "nsh";
import { Command, Input, Menu, MenuItem, type CommandItem } from "nsh/base";
import { alpha, colors, fieldText, Icon, menuPopup, menuItemLook, menuItemLabel, type IconName, RoundButton } from "../../../../components/gallery-ui";
import { Action, Tool } from "../sidebar/controls";
import { CommandEmpty } from "../../../../components/gallery-ui/command";
import type { WorkspaceTab } from "../../layout/detail-layout";
import { getLauncherPluginItems } from "../../../../plugins/app";
import { Empty, note, row, type DetailData } from "./parts";

export type LaunchTab = WorkspaceTab;

type Option = CommandItem & { tab: LaunchTab; icon?: IconName };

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

export function Launcher(p: { model: DetailData; openAgent: (id:string)=>void; open: (tab: LaunchTab) => void; spawn: (shell?:string) => void; browse: (url: string) => void }) {
  const { t, store, data } = p.model;
  const query = signal("");
  const hint = () => t("搜索或输入网址", "Search or enter a URL");
  const heading = (group: string) => group === "subagents" ? t("子代理", "Subagents") : t("后台任务", "Background Tasks");
  const count = (group: string) => group === "subagents" ? store.transcript().subagents.length || data().dispatches.length : store.transcript().jobs.length;
  const options = computed(() => {
    const { subagents, jobs } = store.transcript();
    const text = query().trim();
    const items: Option[] = [];
    function add(tab: LaunchTab, icon: IconName | undefined, label: string, id: string = tab, group?: string) {
      items.push({ id, tab, label, icon, group, keywords: group ? [tab, heading(group)] : [tab] });
    }
    add("changes", "review-files", t("审查", "Review"));
    add("files", "file", t("文件", "Files"));
    add("terminal", "terminal", t("新建终端", "New Terminal"));
    add("browser", "globe", t("浏览器", "Browser"));
    for (const pluginItem of getLauncherPluginItems(store, t)) {
      add(pluginItem.tab, pluginItem.icon, pluginItem.label, pluginItem.id);
    }
    const limit = text ? Infinity : 4;
    const agents = subagents.length
      ? subagents.slice(-limit).reverse().map(a => ({ id: 'agent:' + a.id, label: a.role || a.name || a.id, status: a.status }))
      : data().dispatches.slice(-limit).reverse().map(a => ({ id: 'call:' + a.callSeq + '-' + a.callId, label: a.summary || a.name, status: a.status }));
    for (const a of agents) {
      const icon = /^(completed|done|success|succeeded|finished)$/i.test(a.status) ? "check-circle" : /fail|error|cancel|abort/i.test(a.status) ? "close" : "clock";
      add("subagents", icon, a.label, a.id, "subagents");
    }
    if (agents.length) add("subagents", undefined, t("查看全部", "See all"), "all-agents", "subagents");
    for (const job of [...jobs].sort((a,b) => b.startedAt - a.startedAt).slice(0, limit)) {
      add("jobs", "terminal", job.command, 'job:' + job.id, "jobs");
    }
    if (jobs.length) add("jobs", undefined, t("查看全部", "See all"), "all-jobs", "jobs");
    if (text && destination(text)) add("browser", "search", text, "navigate");
    return items;
  });
  const option = (id: string) => options().find(item => item.id === id);
  return <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 20, alignItems: "center" }}>
    <View style={{ flex: 1, width: "100%", maxWidth: 580, position: "relative" }}>
      <Command style={{ flex: 1 }} items={options()} accessibilityLabel={hint()}
        testID="workspace-launcher" placeholder={hint()} query={query()} onQueryChange={e => query.set(e.query)}
        searchPrefix={<Icon name="search" size={16} tint={colors.muted} />}
        searchBarStyle={{ ...row, paddingHorizontal: 13, height: 34, borderWidth: 1, borderRadius: 17,
          borderColor: alpha(colors.text, .15), backgroundColor: colors.surface, marginRight: 36, marginBottom: 14 }}
        searchStyle={{ ...fieldText({ inWell: true }), flex: 1 }} listStyle={{ flex: 1 }}
        empty={<CommandEmpty label={t("请输入有效的 HTTP 或 HTTPS 网址", "Enter a valid HTTP or HTTPS URL")} />}
        itemClass="rounded-[8px] hover:bg-hover focus:bg-hover active:opacity-70"
        renderGroup={group => <View style={{ ...row, gap: 6, paddingHorizontal: 12, paddingTop: 22, paddingBottom: 5 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.muted }}>{heading(group.heading)}</Text>
          <View style={{ borderRadius: 9, paddingHorizontal: 6, backgroundColor: alpha(colors.text, .06) }}>
            <Text style={{ fontSize: 11, fontWeight: "600", color: colors.muted }}>{count(group.heading)}</Text>
          </View>
        </View>}
        renderItem={entry => {
          const terminal = entry.id === "terminal";
          const all = entry.id.startsWith("all-");
          return <View style={{ ...row, gap: 8, height: 32, paddingLeft: 12, paddingRight: 6 }}>
            <If when={entry.id.startsWith('agent:')} else={!all ? <Icon name={option(entry.id)?.icon ?? "file"} size={16} tint={terminal ? colors.accent : colors.muted} /> : null}>
              <AgentStatus status={store.transcript().subagents.find(a=>'agent:'+a.id===entry.id)?.status ?? 'idle'}/>
            </If>
            <Text style={{ flex: 1, minWidth: 0, fontSize: all ? 13 : 14, color: colors.text, numberOfLines: 1 }}>{entry.label}</Text>
            {terminal ? <Menu align="end" {...menuPopup({ minWidth: 146 })} trigger={
              <Tool compact name="ellipsis" testID="launcher-shells" label={t("选择默认终端", "Choose default shell")} />
            }>
              <Each of={store.shells()} key={shell => shell}>{shell =>
                <MenuItem {...menuItemLook()} accessibilityLabel={shell()} onSelect={() => {
                  const selected = shell();
                  store.selectShell(selected);
                  p.spawn(selected);
                }}>
                  <Text style={{ ...menuItemLabel(), flex: 1 }}>{shell()}</Text>
                  <If when={store.preferredShell() === shell()}><Icon name="check" size={15} tint={colors.text} /></If>
                </MenuItem>}
              </Each>
            </Menu> : null}
            {entry.id === "navigate" ? <Text style={note()}>{t("在浏览器中打开", "Open in browser")}</Text> : null}
          </View>;
        }}
        onSelect={({ id }) => {
          const item = option(id);
          if (id.startsWith('agent:')) p.openAgent(id.slice(6));
          else if (id === "terminal") p.spawn(store.preferredShell());
          else if (id === "navigate") {
            const url = destination(query());
            if (url) p.browse(url);
          } else if (item) p.open(item.tab);
        }} />
      <View style={{ position: "absolute", top: 2, right: 0 }}>
        <Menu {...menuPopup()} align="end" trigger={<Tool name="more-vertical" label={t("更多", "More")} />}>
          <Action label={t("轨迹", "Trace")} onSelect={() => p.open("trajectory")} />
          <Action label={t("进度", "Progress")} onSelect={() => p.open("progress")} />
          <Action label={t("上下文", "Context")} onSelect={() => p.open("context")} />
        </Menu>
      </View>
    </View>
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
