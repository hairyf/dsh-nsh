import { batch, computed, linkedSignal, platform, safeArea, signal, Storage, windowSize } from "nsh";
import { chrome } from "../config/layout";
import { detailGeometry } from "./detail-geometry";

export type SessionTab = "trajectory" | "changes" | "files" | "progress" | "context" | "subagents" | "jobs";

export type WorkspaceTab = SessionTab | "terminal" | "browser" | "side" | "plugins" | "new";

export const commandTabs: Record<string, SessionTab> = {
  review: "changes", changes: "changes", trace: "trajectory", info: "context", status: "context", cost: "context", context: "context",
  timeline: "progress", goal: "progress", todo: "progress", agents: "subagents", jobs: "jobs",
};

export function resolveDetail(width: number, height: number, inner: number, sidebar: number, open: boolean) {
  return detailGeometry({ width, height, inner, sidebar, open, desktop: platform.desktop, railWidth: chrome.sidebar.rail });
}

export function createDetailLayout(session: () => string | null, sidebar: () => number) {
  const panel = signal(true), tab = signal<SessionTab>("trajectory"), terminalMode = signal(false);
  const workspaceRequest=linkedSignal<{tab:WorkspaceTab}|null>(()=>{session();return null;});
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
  let beforeToggle: ((opening: boolean) => void) | undefined;
  const bindPanelMotion = (notify: (opening: boolean) => void) => {
    beforeToggle = notify;
    return () => { beforeToggle = undefined; };
  };
  let changed = false;
  const key = "layout_detail_panel_open";
  void Storage.getItem(key).then(v => { if (!changed && v !== null) panel.set(v !== "false"); }, () => {});
  const setDraft = (open: boolean, animate = true) => {
    batch(() => {
      if (animate && open !== draftOpen()) beforeToggle?.(open);
      draftOpen.set(open);
    });
  };
  const setPanel = (open: boolean, animate = true) => {
    changed = true;
    // Arm the native frame transition in the same turn as the user's change.
    // Neither restoring a preference nor moving between window classes glides.
    batch(() => {
      if (animate && open !== panel()) beforeToggle?.(open);
      panel.set(open);
    });
    // Like LayoutPrefsController, keep the preference for this run without storage.
    void Storage.setItem(key, String(open)).catch(() => {});
  };
  const dismiss = () => { workspaceRequest.set(null); maximized.set(false); terminalMode.set(false); draftOpen.set(false); overlay.set(false); requested.set(null); };
  const close = () => { if (wide()) { if (session() || terminalMode()) setPanel(false); else setDraft(false); } dismiss(); };
  const open = (target?: SessionTab) => {
    const id = session();
    terminalMode.set(false);
    if (target) { workspaceRequest.set({tab:target}); tab.set(target); if (id) requested.set({id, tab: target}); }
    else if (layout().mode === "page") tab.set("trajectory");
    if (wide()) {
      if (id) setPanel(true);
      else setDraft(true);
    } else {
      overlay.set(true);
    }
  };
  const openWorkspace = (target:WorkspaceTab) => {
    open();
    workspaceRequest.set({tab:target});
  };
  const openTerminal = () => {
    workspaceRequest.set({tab:"terminal"});
    terminalMode.set(true);
    if (wide()) setPanel(true);
    else overlay.set(true);
  };
  const toggleTerminal = () => {
    if (terminalMode() && shown()) {
      terminalMode.set(false);
      if (!session()) close(); else if (!wide()) overlay.set(true);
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
  return { layout, workspaceRequest, openWorkspace, maximized, wide, shown, tab, terminalMode, requested, dismiss, close, open, openTerminal, toggleTerminal, onLayout, bindPanelMotion, panelWidth, maxPanelWidth, minPanelWidth: DETAIL_MIN, setPanelWidth, toggle: () => shown() ? close() : open() };
}

export type DetailLayout = ReturnType<typeof createDetailLayout>;
