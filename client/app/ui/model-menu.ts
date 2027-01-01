import type { DshStore } from "../../shared/app-store";

export type ModelMenuPane = { key: string; title: string };

export function modelMenuControls(
  store: DshStore,
  dismiss: () => void,
  open: (pane: ModelMenuPane) => void,
) {
  const locked = () => !store.engineReady() || store.sending() || store.syncing();
  return () => ({
    locked: locked(),
    dismiss,
    openPane(pane: ModelMenuPane) {
      if (!locked()) open(pane);
    },
    reportFailure(message: string) {
      store.showNotice(store.settings().lang === "zh-CN" ? "模型" : "Model", message, "error");
    },
  });
}
