import { signal } from "nsh";

export type ScheduleFilter = "active" | "paused" | "ended" | "all";
export type ScheduleDetailTab = "rule" | "records";

export interface SchedulePrefill {
  title?: string;
  prompt?: string;
}

export function createSchedulesState() {
  const filter = signal<ScheduleFilter>("active");
  const search = signal("");
  const selectedId = signal<string | null>(null);
  const manualOpen = signal(false);
  const detailTab = signal<ScheduleDetailTab>("rule");
  const prefill = signal<SchedulePrefill | null>(null);

  const selectTask = (id: string) => {
    manualOpen.set(false);
    prefill.set(null);
    detailTab.set("rule");
    selectedId.set(id);
  };

  const openCreate = (seed?: SchedulePrefill) => {
    selectedId.set(null);
    prefill.set(seed ?? null);
    detailTab.set("rule");
    manualOpen.set(true);
  };

  const closeDetail = () => {
    selectedId.set(null);
    manualOpen.set(false);
    prefill.set(null);
  };

  return {
    filter,
    search,
    selectedId,
    manualOpen,
    detailTab,
    prefill,
    selectTask,
    openCreate,
    closeDetail,
  };
}

export type SchedulesController = ReturnType<typeof createSchedulesState>;
