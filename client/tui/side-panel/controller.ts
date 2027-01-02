import { createPanelSlots, tuiPanels, panelCommandSlot } from "../../inject/panels";
import { cleanup, computed, effect, keymap, linkedSignal, signal, type ViewRef } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { FilePreviewRequest } from "../../shared/contracts/rpc";
import type { DraftImage } from "../../shared/prompt-images";
import type { TuiPanelId } from "../types/navigation";
import { canSplit, DEFAULT_RATIO, nudgeRatio, resizeRatio, RESIZE_STEP_COLUMNS, resolveSidePanelGeometry } from "./dimensions";

type PanelKeys = (key: string) => boolean;
export interface ControlledPanel {
  activePanel: () => TuiPanelId;
  zoomed: () => boolean;
  onSelectPanel: (id: TuiPanelId) => void;
  onToggleZoom: () => void;
  onClose: () => void;
}

export function createSidePanel(
  store: DshStore,
  columns: () => number,
  editorOpen: () => boolean,
  enabled: () => boolean = () => store.overlay() === null,
  focusPrompt?: () => void,
  controlled?: ControlledPanel,
) {
  const prefs = () => store.settings().sidePanel;
  const panels = computed(() => tuiPanels(store));
  const selected = signal<string>(prefs().activePanel);
  const workspaceKey = computed(() => JSON.stringify([store.deviceScope(), store.activeSessionId(), store.transcript().cwd]));
  const file = linkedSignal<{ name: string; request?: FilePreviewRequest; draft?: DraftImage } | null>(() => {
    workspaceKey();
    return null;
  });
  effect(() => {
    const draft = file()?.draft;
    if (draft && !store.draftImages().includes(draft)) file.set(null);
  });
  const activePanel = () => file() ? "workspace" : panels().find(p => p.id === (controlled?.activePanel() ?? selected()) || (!controlled && p.short === selected()))?.id ?? panels()[0].id;
  const focus = signal(false);
  const zoom = signal(false);
  const zoomed = controlled?.zoomed ?? zoom;
  const available = () => prefs().splitEnabled && !editorOpen() && canSplit(columns());
  // Rust stores the *side* fraction (0.32); the upstream geometry takes the
  // *chat* fraction (0.68). Round only the f32 noise at this boundary.
  const ratio = () => prefs().ratio > 0 && prefs().ratio < 1
    ? Math.round((1 - prefs().ratio) * 1e7) / 1e7 : DEFAULT_RATIO;
  const preview = signal<number | null>(null);
  const geometry = computed(() => {
    if (file() && !available()) return { chat: 0, panel: Math.max(0, columns() - 1) };
    return resolveSidePanelGeometry({
      columns: columns(), open: available() && (!!file() || !!controlled || prefs().open), zoom: preview() === null && zoomed(), ratio: preview() ?? ratio(),
    });
  });
  const split = () => geometry() !== null;
  const focused = () => focus() && split();
  const slots = createPanelSlots(store, id => split() && activePanel() === id);
  const pluginPanel = () => slots().get(activePanel());
  const pending = computed(() => focused() && enabled() && !!pluginPanel()?.pending?.());
  const chatColumns = () => geometry()?.chat ?? columns();
  const panelColumns = () => geometry()?.panel ?? 0;
  let panelView: ViewRef | undefined;
  let handle: PanelKeys | undefined;
  let input: ViewRef | undefined;
  const editing = signal(false);
  const save = (patch: { open?: boolean; ratio?: number }) => {
    store.updateSettings({ sidePanel: { ...prefs(), ...patch } });
  };
  const focusPanel = () => {
    if (!split()) return;
    focus.set(true);
    if (!editing() && enabled()) panelView?.focus();
  };
  const focusChat = () => {
    if (!focus()) return;
    focus.set(false);
    input?.blur();
    editing.set(false);
    if (enabled()) focusPrompt?.();
  };
  const openFile = (name: string, request?: FilePreviewRequest, draft?: DraftImage) => {
    file.set({ name, request, draft });
    focusPanel();
  };
  const closeFile = () => file.set(null);
  const reloadFile = () => file.update(current => current && { ...current });
  const close = () => {
    closeFile();
    focusChat();
    if (controlled) controlled.onClose();
    else if (prefs().open) save({ open: false });
  };
  const ensureOpen = () => {
    if (!controlled && !prefs().open) save({ open: true });
  };
  const openPanel = (id: TuiPanelId) => {
    if (!panels().some(p => p.id === id)) return;
    closeFile();
    if (controlled) controlled.onSelectPanel(id);
    else selected.set(id);
    ensureOpen();
    focusPanel();
  };
  const toggleSmart = () => {
    if (!available()) return;
    if (focused()) close();
    else openPanel(activePanel());
  };
  const toggleOpen = () => {
    if (prefs().open || controlled) close();
    else ensureOpen();
  };
  const toggleZoom = () => {
    if (!split()) return;
    if (controlled) controlled.onToggleZoom();
    else zoom.update(v => !v);
  };
  const cycle = (delta: number) => {
    const index = panels().findIndex(p => p.id === activePanel());
    openPanel(panels()[(index + panels().length + delta) % panels().length].id);
  };
  const command = (raw: string) => {
    const arg = raw.trim().toLowerCase();
    if (arg === "toggle") { toggleOpen(); return true; }
    if (!available()) return false;
    if (arg === "zoom") {
      ensureOpen();
      toggleZoom();
      return true;
    }
    const alias = arg === "trajectory" ? "trace" : (panelCommandSlot(store, arg)?.id ?? arg);
    const target =
      !arg || arg === "focus"
        ? activePanel()
        : panels().find((p) => p.id === alias || p.short === alias)?.id;
    if (!target) return false;
    openPanel(target);
    return true;
  };
  const previewResize = (chat: number) => {
    if (split()) preview.set(resizeRatio(columns(), Math.round(chat)));
  };
  const finishResize = (commit: boolean) => {
    const next = preview();
    if (commit && next !== null && split()) {
      save({ ratio: 1 - next });
      if (zoomed()) toggleZoom();
    }
    preview.set(null);
  };
  const nudge = (direction: number) => {
    const next = nudgeRatio(columns(), ratio(), direction * RESIZE_STEP_COLUMNS);
    const chat = Math.floor(columns() * next + 1e-6);
    save({ ratio: 1 - resizeRatio(columns(), chat) });
  };
  const leaveInput = () => {
    input?.blur();
    input = undefined;
    editing.set(false);
    focusPanel();
  };
  const escape = () => {
    if (!enabled() || !focused()) return false;
    if (editing()) { leaveInput(); handle?.("escape"); }
    else if (!handle?.("escape")) focusChat();
    return true;
  };
  const bind = (fn: PanelKeys) => {
    handle = fn;
    cleanup(() => { if (handle === fn) handle = undefined; });
  };
  const attachInput = (ref: ViewRef) => {
    focus.set(true);
    input = ref;
    editing.set(true);
  };
  const detachInput = (ref: ViewRef) => {
    if (input !== ref) return;
    input = undefined;
    editing.set(false);
  };
  const attach = (ref: ViewRef) => {
    panelView = ref;
    if (focused() && enabled()) ref.focus();
  };
  const detach = () => {
    preview.set(null);
    panelView = undefined;
    input = undefined;
    editing.set(false);
  };
  const dispatch = ({ keystroke: key }: { keystroke: string }) => {
    if (!focused() || !enabled() || editing() || handle?.(key)) return;
    if (key === "left" || key === "[") cycle(-1);
    else if (key === "right" || key === "]") cycle(1);
    else if (key === "z") toggleZoom();
    else if (key === "plus" || key === "shift+plus") nudge(-1);
    else if (key === "minus" || key === "shift+minus") nudge(1);
    else if (/^[0-9]$/.test(key)) {
      const target = panels().find(item => item.num === key);
      if (target) openPanel(target.id);
    }
  };
  effect(() => {
    if (!split() && focus()) focusChat();
  });
  effect(() => {
    if (!focused() || !enabled() || pending()) return;
    if (editing()) return keymap.bind({ tab: leaveInput, up: leaveInput }, { when: "always" });
    const keys = ["left", "right", "[", "]", "plus", "shift+plus", "minus", "shift+minus", "tab", "shift+tab",
      "enter", "space", "home", "end", ..."0123456789abcdefghijklmnopqrstuvwxyz"];
    // NSH's default repeat=false does the job of Ink's legacy hold timer.
    // Some terminal hosts keep the readonly prompt's native focus. Only the
    // focused, non-editing side pane owns these keys, independently of that ref.
    const stop = keymap.bind(Object.fromEntries(keys.map(k => [k, dispatch])), { forFocus: true, overFocused: true, when: "always" });
    const stopRepeat = keymap.bind({ up: dispatch, down: dispatch, pageup: dispatch, pagedown: dispatch }, { repeat: true, when: "always" });
    return () => { stop(); stopRepeat(); };
  });
  return { panels, slots, pluginPanel, pending, split, focused, activePanel, zoomed, chatColumns, panelColumns, toggleSmart, toggleOpen, toggleZoom,
    file, openFile, closeFile, reloadFile, workspaceKey,
    focusChat, focusPanel, openPanel, cycle, command, previewResize, finishResize, close, escape, bind, attach, detach, attachInput, detachInput, leaveInput, editing };
}

export type SidePanel = ReturnType<typeof createSidePanel>;
