import { batch, LayoutAnimation, reduceMotion, computed, linkedSignal, platform, safeArea, signal, Storage, windowSize } from "nsh";
import { detailGeometry } from "./detail-geometry";

export type SessionTab = "trajectory" | "changes" | "files" | "progress" | "context" | "subagents" | "jobs";

export type WorkspaceTab = SessionTab | "terminal" | "browser" | `plugin:${string}` | "new";

export const commandTabs: Record<string, SessionTab> = {
  review: "changes", changes: "changes", trace: "trajectory", info: "context", status: "context", cost: "context", context: "context",
  timeline: "progress", goal: "progress", todo: "progress", agents: "subagents", jobs: "jobs",
};

export function createDetailLayout(
  session: () => string | null,
  sidebar: () => number,
  browserSession = session,
) {
  const panel = signal(true),
    terminalMode = signal(false);
  // Hiding the inspector is not closing its tabs. Reset only for a new session.
  const browserProgress = linkedSignal<{id:string; childId:string; text:string; thinking:boolean; reasoning:boolean; pending:string}|null>(()=>{browserSession();return null;});
  const desktopSection = linkedSignal(():WorkspaceTab=>{session();return "new";});
  const desktopTabs = linkedSignal(():WorkspaceTab[]=>{session();return [];});
  const workspaceRequest=linkedSignal<{tab:WorkspaceTab;instanceKey?:string;initialValue?:string;agentId?:string;resourceId?:string}|null>(()=>{session();return null;});
  const maximized = linkedSignal(():boolean=>{session();return false;});
  const draftOpen = linkedSignal((): boolean => { session(); return false; });
  const overlay = linkedSignal((): boolean => { session(); return false; });
  const layout = computed(() => {
    const { width, height } = windowSize();
    const inner = width - safeArea().left - safeArea().right;
    const normal = detailGeometry({
      width,
      height,
      inner,
      sidebar: sidebar(),
      desktop: platform.desktop,
    });
    if (
      platform.desktop &&
      terminalMode() &&
      width >= 840 &&
      height >= 480 &&
      normal.mode !== "panel"
    ) {
      return { mode: "panel", size: 340, rail: true } as const;
    }
    return normal;
  });
  const wide = () => layout().mode === "panel";
  const shown = () => (!wide() ? overlay() : session() || terminalMode() ? panel() : draftOpen());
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
  const dismiss = () =>
    batch(() => {
      maximized.set(false);
      terminalMode.set(false);
      draftOpen.set(false);
      overlay.set(false);
    });
  const close = () => {
    if (wide()) {
      if (session() || terminalMode()) setPanel(false);
      else setDraft(false);
    }
    dismiss();
  };
  const rememberTab = (target: WorkspaceTab) => {
    desktopSection.set(target);
    const tabs = desktopTabs();
    if (tabs.includes(target) && (target === "new" || !tabs.includes("new"))) return;
    const next = tabs.filter(id => id !== "new" || target === "new");
    if (!next.includes(target)) next.push(target);
    desktopTabs.set(next);
  };
  const open = (target?: SessionTab) => {
    rememberTab(target ?? workspaceRequest()?.tab ?? desktopSection());
    const id = session();
    terminalMode.set(!target && workspaceRequest()?.tab === "terminal");
    if (target) workspaceRequest.set({ tab: target });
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
      rememberTab("terminal");
      workspaceRequest.set({tab:"terminal"});
      terminalMode.set(true);
      if (wide()) {
        if (!wasShown) beforeToggle(true);
        setPanel(true, false);
      } else overlay.set(true);
    });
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
    const base =
      customWidth() ?? Math.max(layout().size, Math.round((windowSize().width - sidebar()) * 0.52));
    return Math.max(DETAIL_MIN, Math.min(base, maxPanelWidth()));
  });
  const setPanelWidth = (size: number) => {
    widthEdited = true;
    const clamped = Math.max(DETAIL_MIN, Math.min(Math.round(size), maxPanelWidth()));
    customWidth.set(clamped);
    void Storage.setItem("desktop.detail.width", String(clamped)).catch(() => {});
  };
  return {
    layout,
    browserSession,
    browserProgress,
    desktopTabs,
    desktopSection,
    workspaceRequest,
    dismissedResource,
    openWorkspace,
    maximized,
    setMaximized,
    wide,
    shown,
    terminalMode,
    dismiss,
    close,
    open,
    openTerminal,
    onLayout,
    panelWidth,
    maxPanelWidth,
    minPanelWidth: DETAIL_MIN,
    setPanelWidth,
    toggle: () => (shown() ? close() : open()),
  };
}

export type DetailLayout = ReturnType<typeof createDetailLayout>;
