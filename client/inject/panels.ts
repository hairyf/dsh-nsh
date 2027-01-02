import { computed, effect, signal, untracked, type JSX } from "nsh";
import type { DshStore } from "../shared/app-store";
import { TUI_PANELS } from "../tui/config/layout";
import type { TuiPanelId, TuiPanelSpec } from "../tui/types/navigation";
import type { Surface } from "../tui/side-panel/surface";
import { getActiveTuiPlugins } from "./tui";
import { dynamicTui } from "./dynamic";
import { isAdapterActive } from "./activation";

export interface PanelSlot extends TuiPanelSpec {
  commands: string[];
  labels: [string, string];
  attachmentWarning?: [string, string];
  create(
    store: DshStore,
    visible: () => boolean,
  ): {
    pending?(): boolean;
    submit?(text: string, available: boolean): void;
    render(ctx: Surface): JSX.Element;
  };
}

export function tuiPanels(store: DshStore): TuiPanelSpec[] {
  const panels = [...TUI_PANELS];
  for (const { panelSlot } of getActiveTuiPlugins(store)) {
    if (panelSlot) panels.splice(Number(panelSlot.num) - 1, 0, panelSlot);
  }
  return panels.map((panel, i) => ({ ...panel, num: i === 9 ? "0" : String(i + 1) }));
}

export function panelCommandSlot(store: DshStore, cmd?: string) {
  if (cmd)
    return getActiveTuiPlugins(store).find((p) => p.panelSlot?.commands.includes(cmd))?.panelSlot;
}

export function createPanelSlots(store: DshStore, visible: (id: TuiPanelId) => boolean) {
  const slots = signal(
    new Map<TuiPanelId, ReturnType<PanelSlot["create"]> & Pick<PanelSlot, "labels">>(),
  );
  effect(() => {
    for (const { panelSlot, meta } of dynamicTui.entries(store)) {
      if (!panelSlot) continue;
      const { id, labels } = panelSlot;
      const installed = computed(() =>
        isAdapterActive(store, meta)
          ? JSON.stringify([store.deviceScope(), store.runtime().dshPid])
          : undefined,
      );
      effect(() => {
        const enabled = installed();
        untracked(() => {
          const next = new Map(slots());
          if (enabled) next.set(id, { labels, ...panelSlot.create(store, () => visible(id)) });
          else next.delete(id);
          slots.set(next);
        });
      });
    }
    return () => slots.set(new Map());
  });
  return slots;
}
