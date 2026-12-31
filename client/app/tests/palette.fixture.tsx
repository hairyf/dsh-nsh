import { host, mount, signal } from "nsh";
import type { DshStore } from "../../shared/app-store";
import { Palette } from "../ui/palette";

mount(() => {
  const models = [{ provider: "deepseek-official", id: "deepseek-flash", label: "DeepSeek-V4.1-Flash" }];
  const overlay = signal<string | null>(host.params.workspace ? "workspace" : "model");
  const partial = signal(true);
  const store = {
    overlay,
    settings: () => ({ lang: "zh-CN" }),
    activeSessionId: () => null,
    transcript: () => ({ cwd: "/repo/main" }),
    workspaces: () => [
      { id: "default", path: "/repo/main", name: "default-workspace" },
      { id: "custom", path: "/other/default-workspace", name: "My Project" },
    ],
    models: () => models,
    currentModel: () => models[0], modelKey: (m: typeof models[number]) => m.provider + "/" + m.id,
    catalogPending: () => false, catalogErrors: () => partial() ? ["部分提供商不可用"] : [],
    readCatalog: (refresh: boolean) => { if (refresh) partial.set(false); } } as unknown as DshStore;
  return <Palette store={store} close={() => overlay.set(null)} />;
});
