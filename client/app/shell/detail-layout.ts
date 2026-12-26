import { batch, LayoutAnimation, reduceMotion, computed, linkedSignal, platform, safeArea, signal, Storage, windowSize } from "nsh";
import { chrome } from "../config/layout";
import { detailGeometry } from "./detail-geometry";

export type SessionTab = "trajectory" | "changes" | "files" | "progress" | "context" | "subagents" | "jobs";

export type WorkspaceTab = SessionTab | "terminal" | "browser" | `plugin:${string}` | "new";

export const commandTabs: Record<string, SessionTab> = {
  review: "changes", changes: "changes", trace: "trajectory", info: "context", status: "context", cost: "context", context: "context",
  timeline: "progress", goal: "progress", todo: "progress", agents: "subagents", jobs: "jobs",
};

export function resolveDetail(width: number, height: number, inner: number, sidebar: number, open: boolean) {
  return detailGeometry({ width, height, inner, sidebar, open, desktop: platform.desktop, railWidth: chrome.sidebar.rail });
}

export function createDetailLayout(session: () => string | null, sidebar: () => number, browserSession = session) {
  const panel = signal(true), tab = signal<SessionTab>("trajectory"), terminalMode = signal(false);
  // Hiding the inspector is not closing its tabs. Reset only for a new session.
  const browserProgress = linkedSignal<{id:string; childId:string; text:string; thinking:boolean; reasoning:boolean; pending:string}|null>(()=>{browserSession();return null;});
  const desktopSection = linkedSignal(():WorkspaceTab=>{session();return "new";});
  const desktopTabs = linkedSignal(():WorkspaceTab[]=>{session();return [];});
  const workspaceRequest=linkedSignal<{tab:WorkspaceTab;instanceKey?:string;initialValue?:string;agentId?:string;resourceId?:string}|null>(()=>{session();return null;});
  const maximized = linkedSignal(():boolean=>{session();return false;});
  const draftOpen = linkedSignal((): boolean => { session(); return false; });
  const overlay = linkedSignal((): boolean => { session(); return false; });
  const requested = linkedSignal((): {id: string; tab: SessionTab} | null => { session(); return null; });
  const layout = computed(() => {
    const { width, height } = windowSize();
    const inner = width - safeArea().left - safeArea().right;
    const normal = resolveDetail(width, height, inner, sidebar(), (!!session() || terminalMode() || draftOpen()) && panel());
    if (platform.desktop && terminalMode() && width >= 840 && height >= 480 && normal.mode !== "panel") {
      return { mode: "panel", size: 340, rail: true } as const;
    }
    return normal;
  });
  const wide = () => layout().mode === "panel";
  const shown = () => (!!session() || terminalMode()) ? (wide() ? panel() : overlay()) : (wide() ? draftOpen() : overlay());
  // Arm the transition before changing visibility so the chat resizes in the
  // same native transaction as the inspector's entrance or exit.
  const beforeToggle = (opening: boolean) => {
    if (reduceMotion()) return;
    LayoutAnimation.configureNext({
      duration: opening ? 240 : 200,
      update: { type: "easeInEaseOut" },
      create: { type: "easeOut", property: "opacity", duration: 180 },
      delete: { type: "easeIn", property: "opacity", duration: 150 },
    });
  };
  let changed = false;
  const key = "layout_detail_panel_open";
  void Storage.getItem(key).then(v => { if (!changed && v !== null) panel.set(v !== "false"); }, () => {});
  const setMaximized = (next: boolean) => {
    if (next === maximized()) return;
    batch(() => {
      if (wide() && shown()) beforeToggle(next);
      maximized.set(next);
    });
  };
  const setDraft = (open: boolean, animate = true) => {
    batch(() => {
      if (animate && open !== draftOpen()) beforeToggle(open);
      draftOpen.set(open);
    });
  };
  const setPanel = (open: boolean, animate = true) => {
    changed = true;
    // Arm the native frame transition in the same turn as the user's change.
    // Neither restoring a preference nor moving between window classes glides.
    batch(() => {
      if (animate && open !== panel()) beforeToggle(open);
      panel.set(open);
    });
    // Like LayoutPrefsController, keep the preference for this run without storage.
    void Storage.setItem(key, String(open)).catch(() => {});
  };
  const dismiss = () => { if (!platform.desktop) workspaceRequest.set(null); maximized.set(false); terminalMode.set(false); draftOpen.set(false); overlay.set(false); requested.set(null); };
  const close = () => { if (wide()) { if (session() || terminalMode()) setPanel(false); else setDraft(false); } dismiss(); };
  const rememberDesktopTab = (target: WorkspaceTab) => {
    if (!platform.desktop) return;
    desktopSection.set(target);
    const tabs = desktopTabs();
    if (tabs.includes(target) && (target === "new" || !tabs.includes("new"))) return;
    const next = tabs.filter(id => id !== "new" || target === "new");
    if (!next.includes(target)) next.push(target);
    desktopTabs.set(next);
  };
  const open = (target?: SessionTab) => {
    rememberDesktopTab(target ?? workspaceRequest()?.tab ?? desktopSection());
    const id = session();
    terminalMode.set(platform.desktop && !target && workspaceRequest()?.tab === "terminal");
    if (target) { if (!platform.desktop) desktopSection.set(target); workspaceRequest.set({tab:target}); tab.set(target); if (id) requested.set({id, tab: target}); }
    else if (layout().mode === "page") tab.set("trajectory");
    if (wide()) {
      if (id) setPanel(true);
      else setDraft(true);
    } else {
      overlay.set(true);
    }
  };
  const openWorkspace = (target:WorkspaceTab, initialValue?:string, agentId?:string, resourceId?:string) => batch(() => {
    workspaceRequest.set({tab:target, initialValue, agentId, resourceId});
    open();
  });
  const dismissedResource=signal<{tab:WorkspaceTab;id:string}|null>(null);
  const openTerminal = () => {
    const wasShown = shown();
    batch(() => {
      rememberDesktopTab("terminal");
      workspaceRequest.set({tab:"terminal"});
      terminalMode.set(true);
      if (wide()) {
        if (!wasShown) beforeToggle(true);
        setPanel(true, false);
      } else overlay.set(true);
    });
  };
  const toggleTerminal = () => {
    if (terminalMode() && shown()) {
      if (!session()) { close(); return; }
      terminalMode.set(false);
      if (!wide()) overlay.set(true);
    } else {
      openTerminal();
    }
  };
  // A visible sheet grows into the docked panel on a window resize.
  const onLayout = () => {
    if (wide() && overlay()) { if (session() || terminalMode()) setPanel(true, false); else setDraft(true, false); overlay.set(false); }
    else if (!wide() && terminalMode() && panel()) overlay.set(true);
  };
  const DETAIL_MIN = 300;
  const customWidth = signal<number | null>(null);
  let widthEdited = false;
  void Storage.getItem("desktop.detail.width").then(raw => {
    if (!raw || widthEdited) return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) customWidth.set(parsed);
  }, () => {});
  const maxPanelWidth = computed(() => Math.max(360, windowSize().width - sidebar() - 332));
  const panelWidth = computed(() => {
    const base = customWidth() ?? (platform.desktop ? Math.max(layout().size,Math.round((windowSize().width-sidebar())*.52)) : layout().size);
    return Math.max(DETAIL_MIN, Math.min(base, maxPanelWidth()));
  });
  const setPanelWidth = (size: number) => {
    widthEdited = true;
    const clamped = Math.max(DETAIL_MIN, Math.min(Math.round(size), maxPanelWidth()));
    customWidth.set(clamped);
    void Storage.setItem("desktop.detail.width", String(clamped)).catch(() => {});
  };
  return { layout, browserSession, browserProgress, desktopTabs, desktopSection, workspaceRequest, dismissedResource, openWorkspace, maximized, setMaximized, wide, shown, tab, terminalMode, requested, dismiss, close, open, openTerminal, toggleTerminal, onLayout, panelWidth, maxPanelWidth, minPanelWidth: DETAIL_MIN, setPanelWidth, toggle: () => shown() ? close() : open() };
}

export type DetailLayout = ReturnType<typeof createDetailLayout>;
