import {
  cleanup,
  computed,
  effect,
  lifecycle,
  linkedSignal,
  platform,
  signal,
  untracked,
  View,
  WebView,
} from "nsh";
import { watchBrowserActivity } from "../../../../../client/app/features/browser/browser-activity";
import type { DetailLayout } from "../../../../../client/app/shell/detail-layout";
import { Files } from "../../../../../client/app/features/files/files";
import { BrowserTab, Launcher } from "../../../../../client/app/features/workspace/launcher";
import { projectTurns } from "../../../../../client/app/features/workspace/session-data";
import type { IconName } from "../../../../../client/components/gallery-ui";
import { terminalPane, TerminalScreen } from "../../../../../client/components/terminal/screen";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { TerminalSessionInfo } from "../../../../../client/shared/domain-types";
import { formatComment } from "../../../../../client/shared/draft-comments";
import { blankTranscript } from "../../../../../client/shared/sessions";
import { isLocalPickerDevice, localWorkspace } from "../../../../../client/shared/workspace-access";
import { validateUploads } from "../../shared/uploads";
import type { ChatProps } from "../contracts";
import type { conversationDraft } from "../conversation/reply-draft";

type Kind = "browser" | "terminal" | "files" | "start";
const icons: Record<Kind, IconName> = {
  browser: "globe",
  terminal: "terminal",
  files: "folder",
  start: "sidebar",
};
type Tab = {
  key: string;
  kind: Kind;
  title: string;
  url: string;
  terminal?: string;
};
export type PanelTools = ReturnType<typeof panelTools>;

export function panelTools(
  chat: ChatProps,
  session: () => string,
  draft: ReturnType<typeof conversationDraft>,
  browser: { running: () => boolean; reveal: () => void },
) {
  const { t, store } = chat;
  const device = store.deviceScope?.() ?? chat.scope;
  const tabs = signal<Tab[]>([]);
  const selected = signal("");
  const terminals = signal<TerminalSessionInfo[]>([]);
  const activeSessionId = linkedSignal(() => session() || null);
  const quotedText = signal<string | null>(null);
  let closed = false,
    generation = 0,
    request = 0,
    serial = 0;
  const current = () =>
    !closed && device === (store.deviceScope?.() ?? chat.scope) && !chat.readOnly;
  const folder = () =>
    chat.target.workDir ||
    chat.team.workspace ||
    (chat.team.workspaceId
      ? store.workspaces().find((w) => w.id === chat.team.workspaceId)?.path
      : undefined);
  const local = () => current() && isLocalPickerDevice(store) && store.runtime().connected;
  const owner = computed(() => JSON.stringify([session(), folder(), current(), local()]));
  const transcript = linkedSignal(() => {
    owner();
    return untracked(() => blankTranscript(store.settings(), local() ? folder() : undefined));
  });
  const canBrowse = () => chat.target.kind === "bot" && current();
  const foreground = () => !chat.suspended?.() && lifecycle() !== "background";
  const browserSession = computed(() =>
    canBrowse() && foreground() && store.runtime?.().connected ? activeSessionId() : null,
  );
  const progress = linkedSignal<ReturnType<DetailLayout["browserProgress"]>>(() => {
    browserSession();
    return null;
  });

  function quote(text: string) {
    if (current() && session() && session() === activeSessionId()) draft().quote(text);
  }
  // Shared workspace views must route every attachment and browser command to this part.
  const scoped: DshStore = {
    ...store,
    transcript,
    activeSessionId,
    quotedText,
    sending: linkedSignal(() => !session() || chat.readOnly || draft().sending()),
    terminals,
    draftGeneration: () => generation,
    draftComments: signal([]),
    addDraftComment: (item) => quote(formatComment(item)),
    attachImages(files) {
      if (!current() || !session() || session() !== activeSessionId() || draft().sending()) return;
      validateUploads([...draft().images(), ...files], chat.team.imageLimits);
      draft().attachImages(files);
    },
  };
  const available = computed(() => {
    const items: Exclude<Kind, "start">[] = [];
    const cwd = transcript().cwd;
    if (local() && (!cwd || localWorkspace(scoped, cwd))) {
      if (typeof store.call === "function") items.push("terminal");
      items.push("files");
    }
    if (canBrowse()) items.push("browser");
    return items;
  });
  const model = { store: scoped, t, now: Date.now, data: () => projectTurns(transcript()) };
  const find = (key: string) => tabs().find((item) => item.key === key);
  effect(() => {
    const id = browserSession();
    if (!id) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void WebView.available().then(
      (supported) => {
        if (!supported || cancelled) return;
        stop = watchBrowserActivity(scoped, id, progress, {
          idleDelay: () => (browser.running() ? 150 : 1800),
          reveal() {
            if (browserSession() !== id) return;
            cancelPending();
            const existing =
              find(selected())?.kind === "browser"
                ? selected()
                : tabs().findLast((tab) => tab.kind === "browser")?.key;
            if (existing) selected.set(existing);
            else void open("browser", selected.set);
            browser.reveal();
          },
        });
      },
      () => {},
    );
    return () => {
      cancelled = true;
      stop?.();
    };
  });
  async function stopSession() {
    const id = browserSession();
    if (!id) throw Error("Inactive browser session");
    await chat.api.stop(chat.target);
    if (id === browserSession()) chat.refresh();
  }
  const terminal = (tab: Tab) => terminals().find((item) => item.id === tab.terminal);
  function remove(tab: Tab, beforeRemove?: () => void) {
    if (tab.terminal) {
      if (
        store.deviceScope() === device &&
        !store.call("terminal/close", { id: tab.terminal }) &&
        beforeRemove
      )
        return;
    }
    beforeRemove?.();
    tabs.update((items) => items.filter((item) => item.key !== tab.key));
    if (tab.terminal) terminals.update((items) => items.filter((item) => item.id !== tab.terminal));
  }
  function cancelPending() {
    request++;
  }
  function reset() {
    cancelPending();
    generation++;
    for (const tab of tabs()) remove(tab);
    selected.set("");
    quotedText.set(null);
  }
  cleanup(() => {
    closed = true;
  });
  effect(() => {
    owner();
    return () => untracked(reset);
  });
  function attach() {
    if (quotedText()) quote(quotedText()!);
    quotedText.set(null);
  }
  async function open(kind: Kind, select: (key: string) => void, url = "", shell?: string) {
    if (!current() || !available().length || (kind !== "start" && !available().includes(kind)))
      return;
    const mine = ++request;
    const existing = tabs().find((item) => item.kind === kind);
    if ((kind === "files" || kind === "start") && existing) return select(existing.key);
    const title = {
      browser: t("浏览器", "Browser"),
      files: t("文件", "Files"),
      terminal: t("终端", "Terminal"),
      start: t("开始页", "Start page"),
    }[kind];
    const tab: Tab = { key: "@" + kind + "-" + ++serial, kind, title, url };
    if (kind === "terminal" || kind === "files") {
      try {
        const cwd = transcript().cwd || (await chat.api.folders()).team;
        if (!local() || mine !== request || !chat.details() || chat.suspended?.()) return;
        if (!cwd?.trim() || !localWorkspace(scoped, cwd))
          throw Error(t("工作目录不可用", "Workspace unavailable"));
        if (cwd !== transcript().cwd) transcript.update((value) => ({ ...value, cwd }));
        if (kind === "terminal") {
          const item = store.call<TerminalSessionInfo>("terminal/create", {
            cwd,
            shell: shell ?? store.preferredShell(),
            owner: "plugin:ds-bot",
          });
          if (!item) return;
          terminals.update((list) => [...list, item]);
          tab.terminal = item.id;
        }
      } catch (error) {
        if (current() && mine === request) chat.report(error);
        return;
      }
    }
    tabs.update((items) => [...items, tab]);
    select(tab.key);
  }
  function update(tab: Tab, field: "title" | "url", value: string) {
    if (!value || value === tab[field] || !current()) return;
    tabs.update((items) =>
      items.map((item) => (item.key === tab.key ? { ...item, [field]: value } : item)),
    );
  }
  return {
    tabs,
    selected,
    available,
    canBrowse,
    progress,
    foreground,
    stopSession,
    cancelPending,
    open,
    remove,
    find,
    model,
    update,
    terminal,
    attach,
    icons,
  };
}

export function ToolPanes(p: {
  tools: PanelTools;
  active: string;
  select: (key: string) => void;
  attached: () => void;
}) {
  const { model, tabs, open, available, terminal, update, attach } = p.tools;
  function attached() {
    attach();
    p.attached();
  }
  return (
    <Each of={tabs()} key={(tab) => tab.key}>
      {(tab) => {
        const active = () => p.active === tab().key;
        const initialUrl = tab().url;
        return (
          <View
            testID={"bot-tool-" + tab().key.slice(1)}
            style={{ flex: 1, minHeight: 0, display: active() ? "flex" : "none" }}
          >
            <If when={tab().kind === "browser"}>
              <BrowserTab
                model={model}
                active={active() && p.tools.foreground()}
                url={initialUrl}
                progress={active() ? p.tools.progress() : null}
                stopSession={p.tools.stopSession}
                onNavigate={(url) => update(tab(), "url", url)}
                title={(title) => update(tab(), "title", title)}
                onAttach={attached}
              />
            </If>
            <If when={tab().kind === "files"}>
              <Files model={model} active={active()} onQuote={attached} />
            </If>
            <If when={tab().kind === "terminal" && active() && !!terminal(tab())}>
              <View style={terminalPane}>
                <TerminalScreen
                  store={model.store}
                  session={() => terminal(tab())!}
                  compact={!platform.desktop}
                  embedded
                />
              </View>
            </If>
            <If when={tab().kind === "start" && active()}>
              <Launcher
                model={model}
                tools={available()}
                localShells={available().includes("terminal")}
                spawn={(shell) => void open("terminal", p.select, "", shell)}
                browse={(url) => void open("browser", p.select, url)}
                open={(kind) => {
                  if (kind === "files" || kind === "browser") void open(kind, p.select);
                }}
              />
            </If>
          </View>
        );
      }}
    </Each>
  );
}
