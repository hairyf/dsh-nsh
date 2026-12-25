import { batch, computed, linkedSignal, platform, safeArea, signal, Storage, windowSize } from "nsh";
import { chrome } from "../config/layout";
import { detailGeometry } from "./detail-geometry";

export type SessionTab = "trajectory" | "changes" | "files" | "progress" | "context" | "subagents" | "jobs";

export const commandTabs: Record<string, SessionTab> = {
  trace: "trajectory", info: "context", status: "context", cost: "context", context: "context",
  timeline: "progress", goal: "progress", todo: "progress", agents: "subagents", jobs: "jobs",
};

export function resolveDetail(width: number, height: number, inner: number, sidebar: number, open: boolean) {
  return detailGeometry({ width, height, inner, sidebar, open, desktop: platform.desktop, railWidth: chrome.sidebar.rail });
}

export function createDetailLayout(session: () => string | null, sidebar: () => number) {
  const panel = signal(true), tab = signal<SessionTab>("trajectory"), terminalMode = signal(false);
  const overlay = linkedSignal((): boolean => { session(); return false; });
  const requested = linkedSignal((): {id: string; tab: SessionTab} | null => { session(); return null; });
  const layout = computed(() => {
    const { width, height } = windowSize();
    const inner = width - safeArea().left - safeArea().right;
    const normal = resolveDetail(width, height, inner, sidebar(), (!!session() || terminalMode()) && panel());
    if (platform.desktop && terminalMode() && width >= 840 && height >= 480 && normal.mode !== "panel") {
      return { mode: "panel", size: 340, rail: true } as const;
    }
    return normal;
  });
  const wide = () => layout().mode === "panel";
  const shown = () => (!!session() || terminalMode()) && (wide() ? panel() : overlay());
  let beforeToggle: ((opening: boolean) => void) | undefined;
  const bindPanelMotion = (notify: (opening: boolean) => void) => {
    beforeToggle = notify;
    return () => { beforeToggle = undefined; };
  };
  let changed = false;
  const key = "layout_detail_panel_open";
  void Storage.getItem(key).then(v => { if (!changed && v !== null) panel.set(v !== "false"); }, () => {});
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
  const dismiss = () => { terminalMode.set(false); overlay.set(false); requested.set(null); };
  const close = () => { if (wide()) setPanel(false); dismiss(); };
  const open = (target?: SessionTab) => {
    const id = session();
    if (!id) return;
    terminalMode.set(false);
    if (target) { tab.set(target); requested.set({id, tab: target}); }
    else if (layout().mode === "page") tab.set("trajectory");
    if (wide()) setPanel(true); else overlay.set(true);
  };
  const openTerminal = () => {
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
    if (wide() && overlay()) { setPanel(true, false); overlay.set(false); }
    else if (!wide() && terminalMode() && panel()) overlay.set(true);
  };
  return { layout, wide, shown, tab, terminalMode, requested, dismiss, close, open, openTerminal, toggleTerminal, onLayout, bindPanelMotion, toggle: () => shown() ? close() : open() };
}

export type DetailLayout = ReturnType<typeof createDetailLayout>;
