import {
  batch,
  LayoutAnimation,
  reduceMotion,
  computed,
  linkedSignal,
  platform,
  safeArea,
  signal,
  Storage,
} from "nsh";
import { viewport } from "../../components/native/zoom";
import { compactWindow } from "../utils/geometry";
import { chatReserve, detailGeometry, minDetailWidth, overviewMode, type OverviewMode } from "./detail-geometry";

export type SessionTab = "trajectory" | "changes" | "files" | "progress" | "context" | "subagents" | "jobs";

export type WorkspaceTab = SessionTab | "terminal" | "browser" | `plugin:${string}` | "new";

export const commandTabs: Record<string, SessionTab> = {
  review: "changes",
  changes: "changes",
  trace: "trajectory",
  info: "context",
  status: "context",
  cost: "context",
  context: "context",
  progress: "progress",
  goal: "progress",
  todo: "progress",
  agents: "subagents",
  jobs: "jobs",
};

// One desktop preference across modes. Each conversation owns its visibility and tabs.
const storageKey = "desktop.detail.width";
const customWidth = signal<number | null>(null);
let widthRequested = false;

export function createDetailSizing(
  sidebar: () => number,
  terminalMode: () => boolean = () => false,
) {
  const layout = computed(() => {
    const { width, height } = viewport();
    const inner = width - safeArea().left - safeArea().right;
    const normal = detailGeometry({
      width,
      height,
      inner,
      sidebar: sidebar(),
      desktop: platform.desktop,
    });
    if (terminalMode() && !compactWindow() && normal.mode !== "panel") {
      return { mode: "panel", size: 340, rail: true } as const;
    }
    return normal;
  });
  const wide = () => layout().mode === "panel";
  const available = () =>
    viewport().width - safeArea().left - safeArea().right - (compactWindow() ? 0 : sidebar());
  if (!widthRequested && platform.desktop) {
    widthRequested = true;
    void Storage.getItem(storageKey).then(raw => {
      if (!raw || customWidth() !== null) return;
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) customWidth.set(parsed);
    }, () => {});
  }
  const maxPanelWidth = computed(() => Math.max(minDetailWidth, available() - chatReserve));
  const panelWidth = computed(() => {
    const base = customWidth() ?? layout().size;
    return Math.max(minDetailWidth, Math.min(base, maxPanelWidth()));
  });
  const setPanelWidth = (size: number) => {
    const clamped = Math.max(minDetailWidth, Math.min(Math.round(size), maxPanelWidth()));
    customWidth.set(clamped);
    void Storage.setItem(storageKey, String(clamped)).catch(() => {});
  };
  return { layout, wide, panelWidth, maxPanelWidth, minPanelWidth: minDetailWidth, setPanelWidth };
}

// Arm the transition before changing visibility so the chat resizes in the
// same native transaction as the inspector's entrance or exit.
export function animateDetailPanel(opening: boolean) {
  if (reduceMotion()) return;
  LayoutAnimation.configureNext({
    duration: opening ? 240 : 200,
    update: { type: "easeInEaseOut" },
    create: { type: "easeOut", property: "opacity", duration: 180 },
    delete: { type: "easeIn", property: "opacity", duration: 150 },
  });
}

export function createDetailLayout(
  session: () => string | null,
  sidebar: () => number,
  browserSession = session,
  draftPath?: () => string | null | undefined,
) {
  const panel = signal(true);
  // Drafts have no session ID. Changing folders must also reset the tabs so
  // a terminal cannot reopen in a different directory or on another host.
  const context = computed(() => session() ?? "draft:" + (draftPath?.() ?? ""));
  const terminalMode = linkedSignal((): boolean => {
    context();
    return false;
  });
  const browserProgress = linkedSignal<{
    id: string;
    childId: string;
    text: string;
    thinking: boolean;
    reasoning: boolean;
    pending: string;
  } | null>(() => {
    browserSession();
    return null;
  });
  const desktopSection = linkedSignal((): WorkspaceTab => {
    context();
    return "new";
  });
  const desktopTabs = linkedSignal((): WorkspaceTab[] => {
    context();
    return [];
  });
  const workspaceRequest = linkedSignal<{
    tab: WorkspaceTab;
    instanceKey?: string;
    initialValue?: string;
    agentId?: string;
    resourceId?: string;
  } | null>(() => {
    context();
    return null;
  });
  const maximized = linkedSignal((): boolean => {
    context();
    return false;
  });
  const draftOpen = linkedSignal((): boolean => {
    context();
    return false;
  });
  const overlay = linkedSignal((): boolean => {
    context();
    return false;
  });
  const overviewOpen = linkedSignal((): boolean => {
    context();
    return false;
  });
  const conversationWidth = signal(0);
  const overviewPlacement = computed<OverviewMode | undefined>((previous) =>
    conversationWidth() ? overviewMode(conversationWidth(), viewport().width, previous) : undefined,
  );
  const sizing = createDetailSizing(sidebar, terminalMode);
  const { wide } = sizing;
  const shown = () => (!wide() ? overlay() : session() || terminalMode() ? panel() : draftOpen());
  let changed = false;
  const key = "layout_detail_panel_open";
  void Storage.getItem(key).then(v => { if (!changed && v !== null) panel.set(v !== "false"); }, () => {});
  const setMaximized = (next: boolean) => {
    if (next === maximized()) return;
    batch(() => {
      if (wide() && shown()) animateDetailPanel(next);
      maximized.set(next);
    });
  };
  const setDraft = (open: boolean, animate = true) => {
    batch(() => {
      if (animate && open !== draftOpen()) animateDetailPanel(open);
      draftOpen.set(open);
    });
  };
  const setPanel = (open: boolean, animate = true) => {
    changed = true;
    // Arm the native frame transition in the same turn as the user's change.
    // Neither restoring a preference nor moving between window classes glides.
    batch(() => {
      if (animate && open !== panel()) animateDetailPanel(open);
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
      if (id || terminalMode()) setPanel(true);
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
        if (!wasShown) animateDetailPanel(true);
        setPanel(true, false);
      } else overlay.set(true);
    });
  };
  // Only carry an existing desktop panel into a narrow window, never open a
  // modal over the conversation on an initial compact launch.
  let docked = wide();
  const onLayout = () => {
    if (wide() && overlay()) {
      if (session() || terminalMode()) setPanel(true, false);
      else setDraft(true, false);
      overlay.set(false);
    } else if (!wide() && docked && (session() || terminalMode() ? panel() : draftOpen()))
      overlay.set(true);
    docked = wide();
  };
  return {
    ...sizing,
    overviewOpen,
    conversationWidth,
    overviewPlacement,
    browserSession,
    browserProgress,
    desktopTabs,
    desktopSection,
    workspaceRequest,
    dismissedResource,
    openWorkspace,
    maximized,
    setMaximized,
    shown,
    terminalMode,
    dismiss,
    close,
    open,
    openTerminal,
    onLayout,
    toggle: () => (shown() ? close() : open()),
  };
}

export type DetailLayout = ReturnType<typeof createDetailLayout>;
