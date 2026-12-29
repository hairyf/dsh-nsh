import { ShellMenu } from "../../../components/terminal/shell-menu";
import { shortPath } from "../../../components/native/path-label";
import { browserCursor, BrowserHud } from '../browser/browser-hud';
import { AgentStatus } from './agent-status';
import { BrowserToolbar } from "../browser/browser-toolbar";
import { browserPage } from "../browser/browser-page";
import { capture, destination, webUrl } from "../browser/browser-driver";
import { browserBridge } from "../browser/browser-bridge";
import { addBrowserComment } from "../chat/draft-comments";
import {
  cleanup,
  computed,
  effect,
  linkedSignal,
  openUrl,
  signal,
  Text,
  View,
  WebView,
  type WebViewNavigation,
  type WebViewRef,
} from "nsh";
import { Button as BaseButton, Command, Menu, type CommandItem } from "nsh/base";
import { alpha, Button, colors, fieldText, Icon, menuPopup, type IconName } from "../../../components/gallery-ui";
import { Action, Tool } from "../sessions/controls";
import { activeRemote, isSshPath, workspacePath } from "../ssh-workspace/active";
import { PreviewForm } from "../ssh-workspace/preview-form";
import {
  createPreview,
  invalidPreviewPort,
  previewTarget,
  suggestedPreview,
} from "../ssh-workspace/preview";
import { CommandEmpty } from "../../../components/gallery-ui/command";
import type { DetailLayout, WorkspaceTab } from "../../shell/detail-layout";
import { getLauncherPluginItems } from "../../../inject/app";
import { Empty, note, row, type DetailData } from "./parts";

export type LaunchTab = WorkspaceTab;

type Option = CommandItem & { tab: LaunchTab; icon?: IconName };

// The workspace can switch before its transcript arrives.
function sessionPreview(store: DetailData["store"]) {
  const transcript = store.transcript();
  return transcript.sessionId === store.activeSessionId()
    ? suggestedPreview(transcript.items ?? [])
    : undefined;
}

export function Launcher(p: {
  model: DetailData;
  openAgent: (id: string) => void;
  open: (tab: LaunchTab) => void;
  spawn: (shell?: string) => void;
  localShells: boolean;
  browse: (url: string) => void;
}) {
  const { t, store, data } = p.model;
  const query = signal("");
  const ssh = () => isSshPath(workspacePath(store));
  const hint = () =>
    ssh()
      ? t("搜索或输入网址、端口", "Search or enter a URL or port")
      : t("搜索或输入网址", "Search or enter a URL");
  const suggestion = computed(() =>
    !query().trim() && activeRemote(workspacePath(store)) ? sessionPreview(store) : undefined,
  );
  const badPort = () => ssh() && invalidPreviewPort(query());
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
    if (ssh()) {
      const port = previewTarget(text)?.port;
      add(
        "browser",
        "link",
        t("预览远程端口", "Preview remote port") + (port ? " " + text : ""),
        "port",
      );
    }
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
    if (agents.length)
      add("subagents", undefined, t("查看全部", "See all"), "all-agents", "subagents");
    for (const job of [...jobs].sort((a, b) => b.startedAt - a.startedAt).slice(0, limit)) {
      add("jobs", "terminal", job.description ?? job.command, "job:" + job.id, "jobs");
    }
    if (jobs.length) add("jobs", undefined, t("查看全部", "See all"), "all-jobs", "jobs");
    if (text && !badPort() && !(ssh() && previewTarget(text)) && destination(text))
      add("browser", "search", text, "navigate");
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
            paddingHorizontal: 13,
            height: 34,
            borderWidth: 1,
            borderRadius: 17,
            borderColor: alpha(colors.text, 0.15),
            backgroundColor: colors.surface,
            marginRight: 36,
            marginBottom: 14,
          }}
          searchStyle={{ ...fieldText({ inWell: true }), flex: 1 }}
          listStyle={{ flex: 1 }}
          empty={
            <CommandEmpty
              label={
                badPort()
                  ? t("请输入 1 到 65535 之间的端口号。", "Enter a port between 1 and 65535.")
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
                <If when={entry.id === "port" && suggestion()}>
                  <Button
                    testID="launcher-preview-suggestion"
                    label={t("打开 ", "Open ") + suggestion()?.port}
                    accessibilityLabel={
                      t("预览远程端口 ", "Preview remote port ") + suggestion()?.port
                    }
                    size="small"
                    variant="secondary"
                    onPress={() => {
                      const target = suggestion();
                      if (target) p.browse(target.address);
                    }}
                  />
                </If>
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
                ) : null}
                {entry.id === "navigate" ? (
                  <Text style={note()}>{t("在浏览器中打开", "Open in browser")}</Text>
                ) : null}
              </View>
            );
          }}
          onSelect={({ id }) => {
            const item = option(id);
            if (id.startsWith("agent:")) p.openAgent(id.slice(6));
            else if (id === "terminal") p.spawn(p.localShells ? store.preferredShell() : undefined);
            else if (id === "port") p.browse(previewTarget(query()) ? query().trim() : "");
            else if (id === "navigate") {
              if (badPort() || (ssh() && previewTarget(query()))) return;
              const url = destination(query());
              if (url) p.browse(url);
            } else if (item) p.open(item.tab);
          }}
        />
        <View style={{ position: "absolute", top: 2, right: 0 }}>
          <Menu
            {...menuPopup()}
            align="end"
            trigger={<Tool name="more-vertical" label={t("更多", "More")} />}
          >
            <Action label={t("轨迹", "Trace")} onSelect={() => p.open("trajectory")} />
            <Action label={t("进度", "Progress")} onSelect={() => p.open("progress")} />
            <Action label={t("上下文", "Context")} onSelect={() => p.open("context")} />
          </Menu>
        </View>
      </View>
    </View>
  );
}

export function BrowserTab(p: {
  progress: ReturnType<DetailLayout["browserProgress"]>;
  model: DetailData;
  url: string;
  connection: string;
  showPreview: boolean;
  active: boolean;
  onAttach: () => void;
  title: (title: string) => void;
}) {
  const { t } = p.model;
  const remote = () => activeRemote(workspacePath(p.model.store));
  const hostLabel = () => remote()?.hostName;
  const ssh = () => isSshPath(workspacePath(p.model.store));
  const preview = createPreview(remote);
  const port = signal(ssh() ? (sessionPreview(p.model.store)?.address ?? "") : "");
  const opening = signal(false);
  const forwarded = signal<{ port: number; connection: string; localPort: string } | null>(null);
  const showPort = signal(p.showPreview);
  // A delayed SSH request must never fall through to the local browser.
  const initial = ssh() || p.connection ? previewTarget(p.url) : null;
  const src = signal(initial ? "" : destination(p.url));
  const address = linkedSignal(() => src());
  const pickingPort = () => ssh() && showPort() && !src();
  const state = signal<WebViewNavigation | null>(null);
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
    onLuminance: cursor.sample,
    progress: () => p.progress,
    page: () => page,
    active: () => p.active && !!available() && !isSshPath(workspacePath(store)),
    busy: () => inspecting() || !!state()?.loading,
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
  let revision = 0;
  function stopPreview() {
    ++revision;
    preview.close();
    showPort.set(true);
    forwarded.set(null);
    opening.set(false);
    state.set(null);
    src.set("");
    page = undefined;
    address.set("");
    error.set("");
    p.title("");
  }
  cleanup(() => {
    ++revision;
    preview.close();
  });
  effect(() => {
    const item = forwarded();
    if (item && remote()?.id !== item.connection) {
      queueMicrotask(() => {
        if (forwarded() === item) stopPreview();
      });
    }
  });
  async function openPort(text: string) {
    if (opening()) return;
    const target = previewTarget(text);
    if (!target)
      return error.set(t("请输入 1 到 65535 之间的端口号。", "Enter a port between 1 and 65535."));
    const host = remote();
    if (!host) return error.set(t("请先重新连接工作区。", "Reconnect to the workspace first."));
    const key = ++revision;
    port.set(text.trim());
    showPort.set(true);
    opening.set(true);
    error.set("");
    try {
      const result = await preview.open(target);
      if (key !== revision || !result || host !== remote()) return;
      state.set(null);
      forwarded.set({
        port: result.port,
        connection: host.id,
        localPort: webUrl(result.url)!.port,
      });
      address.set(result.url);
      p.title(hostLabel() + ":" + result.port);
      if (src() === result.url) page?.load({ src: result.url });
      else src.set(result.url);
    } catch {
      if (key === revision)
        error.set(
          t("无法转发端口，请检查 SSH 连接后重试。", "Check the SSH connection and try again."),
        );
    } finally {
      if (key === revision) opening.set(false);
    }
  }
  if (initial) {
    if (p.connection && p.connection === remote()?.id) void openPort(p.url);
    else {
      showPort.set(true);
      if (!p.connection) port.set(p.url);
    }
  }
  const isForwarded = (text: string) => {
    const url = webUrl(text);
    return url?.hostname === "127.0.0.1" && url.port === forwarded()?.localPort;
  };
  function navigate(text: string) {
    const target = ssh() ? previewTarget(text) : null;
    if (ssh() && invalidPreviewPort(text)) {
      return error.set(t("请输入 1 到 65535 之间的端口号。", "Enter a port between 1 and 65535."));
    }
    if (target && !isForwarded(text)) {
      void openPort(text);
      return;
    }
    const url = destination(text);
    if (!url) return error.set(t("请输入有效的 HTTP 或 HTTPS 网址", "Enter a valid HTTP or HTTPS URL"));
    error.set("");
    const current = forwarded();
    const next = webUrl(url);
    if (
      opening() ||
      (current && (next?.hostname !== "127.0.0.1" || next.port !== current.localPort))
    ) {
      ++revision;
      opening.set(false);
      preview.close();
      forwarded.set(null);
    }
    address.set(url);
    if (!src() || !page) src.set(url);
    else page.load({ src: url });
  }
  function changed(event: WebViewNavigation) {
    const previous = state()?.url;
    state.set(event);
    if (!/^https?:\/\//i.test(event.url)) return;
    const current = forwarded();
    const next = webUrl(event.url);
    if (
      current &&
      !opening() &&
      (next?.hostname !== "127.0.0.1" || next.port !== current.localPort)
    ) {
      preview.close();
      forwarded.set(null);
    }
    if (event.url !== previous) address.set(event.url);
    const previewTitle = forwarded() && hostLabel() ? hostLabel() + ":" + forwarded()!.port : "";
    p.title(
      event.title || previewTitle || URL.parse(event.url)?.hostname || t("浏览器", "Browser"),
    );
  }
  async function external() {
    // An unsubmitted remote address must not open on this computer or become a search.
    const text = address();
    if (ssh() && (invalidPreviewPort(text) || (previewTarget(text) && !isForwarded(text)))) {
      return error.set(t("请先在工作区打开预览。", "Open the preview in this workspace first."));
    }
    const url = destination(text);
    if (!url) return;
    const opened = await openUrl(url).then(result => result.opened, () => false);
    if (!opened) store.showNotice("DSH", t("无法打开外部浏览器", "Could not open external browser"), "error");
  }
  return (
    <View style={{ flex: 1 }}>
      <If when={!pickingPort()}>
        <BrowserToolbar
          t={t}
          address={address()}
          onChange={(v) => {
            error.set("");
            address.set(v);
          }}
          navigate={navigate}
          state={state()}
          page={() => page}
          enabled={!!src()}
          inspecting={inspecting()}
          inspect={inspect}
          sending={store.sending()}
          screenshot={screenshot}
          external={external}
          downloads={downloads()}
        />
      </If>
      <If when={forwarded()}>
        <View style={{ ...row, paddingHorizontal: 10, gap: 8 }}>
          <Text style={{ ...note(), flex: 1, numberOfLines: 1 }}>
            {hostLabel()}:{forwarded()?.port}
          </Text>
          <Button
            size="small"
            variant="ghost"
            label={t("停止转发", "Stop forwarding")}
            onPress={stopPreview}
          />
        </View>
      </If>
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

      <If when={error() && !pickingPort()}>
        <Text style={{ ...note(), padding: 10, color: colors.danger, userSelect: "text" }}>
          {error()}
        </Text>
      </If>
      <If when={available() === false}>
        <Empty icon="link" title={t("内嵌浏览器不可用", "Embedded browser unavailable")} />
      </If>
      <View style={{ flex: 1, position: "relative", minHeight: 0 }}>
        <If when={available() && !src()}>
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 8 }}>
            <If
              when={ssh() && showPort()}
              else={
                <If when={!bridge.status()}>
                  <Text style={note()}>{t("搜索或输入网址", "Search or enter URL")}</Text>
                </If>
              }
            >
              <PreviewForm
                t={t}
                host={hostLabel()}
                value={port()}
                busy={opening()}
                error={error()}
                change={(value) => {
                  error.set("");
                  port.set(value);
                }}
                open={() => void openPort(port())}
              />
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
              if (forwarded() && !opening()) {
                stopPreview();
                error.set(
                  t(
                    "无法访问此端口，请确认服务已启动。",
                    "Can't reach this port. Check that the service is running.",
                  ),
                );
                return;
              }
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
          <View style={{ width: 10, height: 10, borderRadius: 1.5, backgroundColor: "#fff" }} />
          <Text style={{ fontSize: 14, fontWeight: "600", color: "#fff" }}>
            {bridge.stopping() ? t("停止中…", "Stopping…") : t("停止", "Stop")}
          </Text>
        </BaseButton>
      </If>
    </View>
  );
}
