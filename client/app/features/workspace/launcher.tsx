import { LucideIcon } from "../../../components/gallery-ui/toast-icons";
import { ShellMenu } from "../../../components/terminal/shell-menu";
import { shortPath } from "../../../components/native/path-label";
import { browserCursor, BrowserHud } from '../browser/browser-hud';
import { AgentStatus } from './agent-status';
import { BrowserToolbar } from "../browser/browser-toolbar";
import { browserPage } from "../browser/browser-page";
import { capture, destination, webUrl } from "../browser/browser-driver";
import { browserBridge } from "../browser/browser-bridge";
import { addBrowserComment } from "../chat/draft-comments";
import { computed, effect, linkedSignal, openUrl, signal, Text, View, WebView, type WebViewNavigation, type WebViewRef } from "nsh";
import { Button as BaseButton, Command, Menu, type CommandItem } from "nsh/base";
import { alpha, Button, colors, fieldText, Icon, menuPopup, type IconName } from "../../../components/gallery-ui";
import { Action, pointer, Tool } from "../sessions/controls";
import { isSshPath, workspacePath } from "../ssh-workspace/active";
import { RemoteTerminalMenu } from "../ssh-workspace/terminal-menu";
import { CommandEmpty } from "../../../components/gallery-ui/command";
import type { DetailLayout, WorkspaceTab } from "../../shell/detail-layout";
import { getLauncherPluginItems } from "../../../inject/app";
import { Empty, note, row, type DetailData } from "./parts";

export type LaunchTab = WorkspaceTab;

type Option = CommandItem & { tab: LaunchTab; icon?: IconName };

export function Launcher(p: {
  model: DetailData;
  openAgent?: (id: string) => void;
  open: (tab: LaunchTab) => void;
  spawn: (shell?: string) => void;
  localShells: boolean;
  tools?: readonly LaunchTab[];
  browse: (url: string) => void;
}) {
  const { t, store, data } = p.model;
  const query = signal("");
  const searchHeight = pointer ? 34 : 40;
  const hint = () =>
    p.tools && !p.tools.includes("browser")
      ? t("搜索", "Search")
      : t("搜索或输入网址", "Search or enter a URL");
  const heading = (group: string) =>
    group === "subagents" ? t("子代理", "Subagents") : t("后台任务", "Background Tasks");
  const count = (group: string) =>
    group === "subagents"
      ? store.transcript().subagents.length || data().dispatches.length
      : store.transcript().jobs.length;
  const options = computed(() => {
    const { subagents, jobs } = store.transcript();
    const text = query().trim();
    const items: Option[] = [];
    function add(tab: LaunchTab, icon: IconName | undefined, label: string, id: string = tab, group?: string) {
      items.push({ id, tab, label, icon, group, keywords: group ? [tab, heading(group)] : [tab] });
    }
    if (!p.tools) add("changes", "review-files", t("审查", "Review"));
    if (!p.tools || p.tools.includes("files")) add("files", "file", t("文件", "Files"));
    if (!p.tools || p.tools.includes("terminal"))
      add("terminal", "terminal", t("新建终端", "New Terminal"));
    if (!p.tools || p.tools.includes("browser")) add("browser", "globe", t("浏览器", "Browser"));
    if (p.tools) {
      if (text && p.tools.includes("browser") && destination(text))
        add("browser", "search", text, "navigate");
      return items;
    }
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
    if (agents.length)
      add("subagents", undefined, t("查看全部", "See all"), "all-agents", "subagents");
    for (const job of [...jobs].sort((a, b) => b.startedAt - a.startedAt).slice(0, limit)) {
      add("jobs", "terminal", job.description ?? job.command, "job:" + job.id, "jobs");
    }
    if (jobs.length) add("jobs", undefined, t("查看全部", "See all"), "all-jobs", "jobs");
    if (text && destination(text)) add("browser", "search", text, "navigate");
    return items;
  });
  const option = (id: string) => options().find((item) => item.id === id);
  return (
    <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 20, alignItems: "center" }}>
      <View style={{ flex: 1, width: "100%", maxWidth: 580, position: "relative" }}>
        <Command
          style={{ flex: 1 }}
          items={options()}
          accessibilityLabel={hint()}
          testID="workspace-launcher"
          placeholder={hint()}
          query={query()}
          onQueryChange={(e) => query.set(e.query)}
          searchPrefix={<Icon name="search" size={16} tint={colors.muted} />}
          searchBarStyle={{
            ...row,
            gap: 8,
            paddingHorizontal: 13,
            height: searchHeight,
            borderWidth: 1,
            borderRadius: searchHeight / 2,
            borderColor: alpha(colors.text, 0.15),
            backgroundColor: colors.surface,
            marginRight: p.tools ? 0 : searchHeight + 8,
            marginBottom: 14,
          }}
          searchStyle={{
            ...fieldText({ inWell: true }),
            paddingHorizontal: 0,
            minWidth: 0,
            height: searchHeight - 2,
          }}
          listStyle={{ flex: 1 }}
          empty={
            <CommandEmpty
              label={
                p.tools && !p.tools.includes("browser")
                  ? t("没有匹配项", "No matches")
                  : t("请输入有效的 HTTP 或 HTTPS 网址", "Enter a valid HTTP or HTTPS URL")
              }
            />
          }
          itemClass="rounded-[8px] hover:bg-hover focus:bg-hover active:opacity-70"
          renderGroup={(group) => (
            <View
              style={{ ...row, gap: 6, paddingHorizontal: 12, paddingTop: 22, paddingBottom: 5 }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.muted }}>
                {heading(group.heading)}
              </Text>
              <View
                style={{
                  borderRadius: 9,
                  paddingHorizontal: 6,
                  backgroundColor: alpha(colors.text, 0.06),
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: colors.muted }}>
                  {count(group.heading)}
                </Text>
              </View>
            </View>
          )}
          renderItem={(entry) => {
            const terminal = entry.id === "terminal";
            const all = entry.id.startsWith("all-");
            return (
              <View style={{ ...row, gap: 8, height: 32, paddingLeft: 12, paddingRight: 6 }}>
                <If
                  when={entry.id.startsWith("agent:")}
                  else={
                    !all ? (
                      <Icon
                        name={option(entry.id)?.icon ?? "file"}
                        size={16}
                        tint={terminal ? colors.accent : colors.muted}
                      />
                    ) : null
                  }
                >
                  <AgentStatus
                    status={
                      store.transcript().subagents.find((a) => "agent:" + a.id === entry.id)
                        ?.status ?? "idle"
                    }
                  />
                </If>
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: all ? 13 : 14,
                    color: colors.text,
                    numberOfLines: 1,
                  }}
                >
                  {entry.label}
                </Text>
                {terminal && p.localShells ? (
                  <ShellMenu
                    store={store}
                    minWidth={146}
                    spawn={p.spawn}
                    trigger={
                      <Tool
                        compact
                        name="ellipsis"
                        testID="launcher-shells"
                        label={t("选择默认终端", "Choose default shell")}
                      />
                    }
                  />
                ) : terminal ? (
                  <RemoteTerminalMenu store={store} open={() => p.open("terminal")} />
                ) : null}
                {entry.id === "navigate" ? (
                  <Text style={note()}>{t("在浏览器中打开", "Open in browser")}</Text>
                ) : null}
              </View>
            );
          }}
          onSelect={({ id }) => {
            const item = option(id);
            if (id.startsWith("agent:")) p.openAgent?.(id.slice(6));
            else if (id === "terminal") p.spawn(p.localShells ? store.preferredShell() : undefined);
            else if (id === "navigate") {
              const url = destination(query());
              if (url) p.browse(url);
            } else if (item) p.open(item.tab);
          }}
        />
        <If when={!p.tools}>
          <View style={{ position: "absolute", top: 0, right: 0 }}>
            <Menu
              {...menuPopup()}
              align="end"
              trigger={<Tool side={searchHeight} name="more-vertical" label={t("更多", "More")} />}
            >
              <Action label={t("轨迹", "Trace")} onSelect={() => p.open("trajectory")} />
              <Action label={t("进度", "Progress")} onSelect={() => p.open("progress")} />
              <Action label={t("上下文", "Context")} onSelect={() => p.open("context")} />
            </Menu>
          </View>
        </If>
      </View>
    </View>
  );
}

export function BrowserTab(p: {
  stopSession?: () => Promise<void>;
  progress: ReturnType<DetailLayout["browserProgress"]>;
  model: DetailData;
  url: string;
  active: boolean;
  onAttach: () => void;
  title: (title: string) => void;
  onNavigate?: (url: string) => void;
}) {
  const { t } = p.model;
  const src = linkedSignal(() => destination(p.url));
  const address = linkedSignal(() => src());
  const state = signal<WebViewNavigation | null>(null);
  const navigating = signal(false);
  const error = signal("");
  const available = signal<boolean | null>(null);
  void WebView.available().then(available.set, () => available.set(false));
  let page: WebViewRef | undefined;
  const store = p.model.store;
  const inspecting = linkedSignal(() => {
    store.activeSessionId();
    void p.active;
    return false;
  });
  const downloads = signal<string[]>([]);
  const currentUrl = () => state()?.url || src();
  const title = () => state()?.title || webUrl(currentUrl())?.hostname || "";
  const cursor = browserCursor();
  const bridge = browserBridge(store, {
    stopSession: p.stopSession,
    onLuminance: cursor.sample,
    progress: () => p.progress,
    page: () => page,
    active: () => p.active && !!available() && !isSshPath(workspacePath(store)),
    busy: () => inspecting() || navigating() || !!state()?.loading,
    url: currentUrl,
    title,
    navigate,
  });

  function updateInspection(enabled: boolean) {
    page?.injectJavaScript(
      'window.__dshPage?.("inspect",' +
        JSON.stringify({
          enabled,
          zh: store.settings().lang === "zh-CN",
          background: colors.raised,
          border: colors.border,
          text: colors.text,
        }) +
        ")",
    );
  }
  function inspect(enabled: boolean) {
    inspecting.set(enabled);
    updateInspection(enabled);
  }
  effect(() => {
    const session = store.activeSessionId();
    if (!p.active) updateInspection(false);
    return () => {
      if (session !== store.activeSessionId()) updateInspection(false);
    };
  });

  function message(data: string) {
    if (!p.active || data.length > 40000 || !webUrl(currentUrl())) return;
    try {
      const item = JSON.parse(data);
      if (item.kind === "dsh-target" && bridge.status()) return cursor.move(item);
      if (!inspecting()) return;
      if (
        item.kind !== "dsh-selection" ||
        typeof item.text !== "string" ||
        typeof item.comment !== "string"
      )
        return;
      inspecting.set(false);
      if (item.cancel || !item.text.trim()) return;
      const text = item.text.slice(0, 2000),
        comment = item.comment.trim().slice(0, 4000);
      if (comment) addBrowserComment(store, { title: title(), url: currentUrl(), text, comment });
      else
        store.quotedText.update((prev) =>
          [prev, title(), currentUrl(), text].filter(Boolean).join("\n"),
        );
      p.onAttach();
    } catch {
      /* Ignore unrelated page messages. */
    }
  }
  async function screenshot() {
    if (!page) return;
    const generation = store.draftGeneration(), url = currentUrl();
    try {
      const {base64:data, mimeType:mediaType} = await capture(store,page,()=>p.active && !store.overlay() && generation===store.draftGeneration() && url===currentUrl());
      if (generation!==store.draftGeneration()) return;
      const size=data.length/4*3-(data.endsWith('==')?2:data.endsWith('=')?1:0);
      store.attachImages([{data,mediaType,size,name:'browser.png'}]);
      p.onAttach();
    } catch { if (p.active && generation === store.draftGeneration() && url === currentUrl()) store.showNotice("DSH", t("截图失败，请重试。", "Screenshot failed. Try again."), "error"); }
  }
  function navigate(text: string) {
    const url = destination(text);
    if (!url) return error.set(t("请输入有效的 HTTP 或 HTTPS 网址", "Enter a valid HTTP or HTTPS URL"));
    error.set("");
    address.set(url);
    navigating.set(true);
    p.onNavigate?.(url);
    if (!src() || !page) src.set(url);
    else page.load({ src: url });
  }
  function changed(event: WebViewNavigation) {
    const previous = state()?.url;
    state.set(event);
    if (!/^https?:\/\//i.test(event.url)) return;
    if (event.url !== previous) {
      address.set(event.url);
      p.onNavigate?.(event.url);
    }
    p.title(event.title || URL.parse(event.url)?.hostname || t("浏览器", "Browser"));
  }
  async function external() {
    const url = destination(address());
    if (!url) return;
    const opened = await openUrl(url).then(result => result.opened, () => false);
    if (!opened) store.showNotice("DSH", t("无法打开外部浏览器", "Could not open external browser"), "error");
  }
  return (
    <View style={{ flex: 1 }}>
      <BrowserToolbar
        t={t}
        address={address()}
        onChange={(v) => address.set(v)}
        navigate={navigate}
        state={state()}
        page={() => page}
        enabled={!!available() && !!src()}
        inspecting={inspecting()}
        inspect={inspect}
        sending={store.sending()}
        screenshot={screenshot}
        external={external}
        downloads={downloads()}
      />
      <If when={bridge.question()}>
        <View style={{ ...row, flexWrap: "wrap", gap: 6, padding: 8 }}>
          <Text style={{ ...note(), flexShrink: 1 }}>
            {t("允许浏览器子代理操作此站点？ ", "Allow browser agent on this site? ") +
              bridge.question()}
          </Text>
          <Button
            size="small"
            label={t("本次标签页", "This tab")}
            onPress={() => bridge.decide("once")}
          />
          <Button
            size="small"
            variant="secondary"
            label={t("始终允许", "Always allow")}
            onPress={() => bridge.decide("always")}
          />
          <Button
            size="small"
            variant="ghost"
            label={t("取消", "Cancel")}
            onPress={() => bridge.decide("cancel")}
          />
        </View>
      </If>

      <If when={error()}>
        <Text style={{ ...note(), padding: 10, userSelect: "text" }}>{error()}</Text>
      </If>
      <If when={available() === false}>
        <Empty icon="link" title={t("内嵌浏览器不可用", "Embedded browser unavailable")} />
      </If>
      <View style={{ flex: 1, position: "relative", minHeight: 0 }}>
        <If when={available() && !src()}>
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 8 }}>
            <If when={!bridge.status()}>
              <Text style={note()}>{t("搜索或输入网址", "Search or enter URL")}</Text>
            </If>
          </View>
        </If>
        <If when={available() && src()}>
          <WebView
            ref={(node) => {
              page = node;
            }}
            src={src()}
            style={{ flex: 1 }}
            onNavigationStateChange={changed}
            injectedJavaScriptBeforeContentLoaded={browserPage}
            injectedJavaScript={browserPage}
            onMessage={({ data }) => message(data)}
            onLoad={(event) => {
              changed(event);
              page?.injectJavaScript(browserPage);
              navigating.set(false);
              bridge.redraw();
            }}
            onDownload={(event) =>
              downloads.update((list) =>
                [
                  event.state +
                    " · " +
                    (event.path
                      ? shortPath(event.path)
                      : event.filename || event.message || event.url),
                  ...list,
                ].slice(0, 20),
              )
            }
            onLoadStart={(event) => {
              cursor.sample(null);
              inspecting.set(false);
              error.set("");
              changed(event);
            }}
            onError={(e) => {
              navigating.set(false);
              const last = state();
              if (last) state.set({ ...last, loading: false });
              error.set(e.message || e.code || t("网页加载失败", "Page load failed"));
            }}
          />
        </If>
        <BrowserHud
          cursor={cursor}
          skipExit={!p.active || !!bridge.stopping()}
          text={bridge.status()}
          idle={!!p.progress?.thinking && !p.progress?.pending}
          reasoning={!!p.progress?.reasoning}
          thinkingLabel={t("思考中", "Thinking")}
        />
      </View>
      <If when={p.active && !!p.progress?.childId}>
        <BaseButton
          testID="browser-stop"
          accessibilityLabel={t("停止", "Stop")}
          onPress={() => void bridge.stop()}
          style={{
            ...row,
            position: "absolute",
            bottom: 16,
            alignSelf: "center",
            height: 36,
            paddingHorizontal: 12,
            gap: 6,
            borderRadius: 18,
            backgroundColor: "#dc5351",
            cursor: "pointer",
            opacity: bridge.stopping()?.length ? 0.7 : 1,
          }}
          hoverStyle={{ backgroundColor: "#cb4442" }}
        >
          <LucideIcon name="square-filled" size={12} tint={colors.knob} />
          <Text style={{ fontSize: 14, fontWeight: "600", color: colors.knob }}>
            {bridge.stopping() ? t("停止中…", "Stopping…") : t("停止", "Stop")}
          </Text>
        </BaseButton>
      </If>
    </View>
  );
}
