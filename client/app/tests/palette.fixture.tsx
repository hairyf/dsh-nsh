import { mount, signal } from "nsh";
import type { DshStore } from "../../shared/app-store";
import { Palette } from "../ui/palette";

mount(() => {
  const models = [{ provider: "deepseek-official", id: "deepseek-flash", label: "DeepSeek-V4.1-Flash" }];
  const overlay = signal<string | null>("model");
  const store = { overlay, settings: () => ({lang:"zh-CN"}), transcript: () => ({}), models: () => models,
    currentModel: () => models[0], modelKey: (m: typeof models[number]) => m.provider + "/" + m.id,
    catalogPending: () => false, catalogErrors: () => [] } as unknown as DshStore;
  return <Palette store={store} close={() => overlay.set(null)} />;
});
