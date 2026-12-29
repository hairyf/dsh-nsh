type Route = { provider: string; model: string };
type Model = Route | "automatic" | "primary" | "auxiliary";
type Choice = {
  value: string;
  title: string;
  disabled?: boolean;
  route?: Route;
  modelName?: string;
  providerName?: string;
};
type Effort = { id: string; name: string };
type Slot = {
  settingsNs: string;
  label: { en: string; zh?: string };
  defaultModel: "auxiliary" | "primary";
  defaultEffort: "inherit" | "lowest";
  notice?: "history" | "fullAccess" | "sessionLog";
};
export interface AuxiliaryCatalog {
  groups: {
    id: string;
    name: string;
    models: { id: string; name: string; reasoning?: { efforts: Effort[] } }[];
  }[];
  default: Route;
  auxiliaryAutomatic?: Route | "primary" | null;
  auxiliarySlots?: Slot[];
  failures: { name: string }[];
}
export interface ModelSetting {
  ns: string;
  revision: number;
  value: { model?: Model; reasoningEffort?: string };
}
export interface AuxiliarySettings {
  writable: boolean;
  namespaces: ModelSetting[];
}
const key = (model: Model) =>
  typeof model === "string" ? model : JSON.stringify([model.provider, model.model]);

export function auxiliaryRows(catalog: AuxiliaryCatalog, settings: AuxiliarySettings, zh: boolean) {
  const shared = settings.namespaces.find((row) => row.ns === "auxiliary-model");
  if (!shared) return [];
  const routes = catalog.groups.flatMap((group) =>
    group.models.map((model) => {
      const route = { provider: group.id, model: model.id };
      return {
        route,
        modelName: model.name,
        providerName: group.name,
        value: key(route),
        title: model.name + " · " + group.name,
        efforts: model.reasoning?.efforts ?? [],
      };
    }),
  );
  const unavailable = zh ? "不可用" : "Unavailable";
  const tasks = catalog.auxiliarySlots ?? [];
  return [undefined, ...tasks].flatMap((task) => {
    const setting = task ? settings.namespaces.find((row) => row.ns === task.settingsNs) : shared;
    if (!setting) return [];
    const model = setting.value.model ?? task?.defaultModel ?? "automatic";
    const choices: Choice[] = task
      ? [
          { value: "auxiliary", title: zh ? "使用默认辅助模型" : "Use default auxiliary model" },
          { value: "primary", title: zh ? "主模型" : "Primary model" },
        ]
      : [{ value: "automatic", title: zh ? "自动" : "Automatic" }];
    if (typeof model === "object" && !routes.some((row) => row.value === key(model))) {
      choices.push({
        value: key(model),
        title: unavailable + " · " + model.provider + "/" + model.model,
        disabled: true,
      });
    }
    choices.push(...routes);
    const policy = model === "auxiliary" ? (shared.value.model ?? "automatic") : model;
    const preview = policy === "automatic" ? catalog.auxiliaryAutomatic : policy;
    const target = preview === "primary" ? catalog.default : preview;
    const efforts = target ? (routes.find((row) => row.value === key(target))?.efforts ?? []) : [];
    const inherited =
      task?.defaultEffort === "inherit" && model === "auxiliary"
        ? shared.value.reasoningEffort
        : undefined;
    const level =
      task?.defaultEffort === "lowest" ? efforts[0] : efforts.find((row) => row.id === inherited);
    const effort = setting.value.reasoningEffort;
    const levels: Choice[] = [
      { value: "", title: (zh ? "默认" : "Default") + (level ? " · " + level.name : "") },
    ];
    if (effort && !efforts.some((row) => row.id === effort))
      levels.push({ value: effort, title: unavailable + " · " + effort, disabled: true });
    levels.push(...efforts.map((row) => ({ value: row.id, title: row.name })));
    const clear = { op: "unset", path: ["reasoningEffort"] };
    return [
      {
        setting,
        choices,
        model: key(model),
        levels,
        supportsEffort: efforts.length > 0,
        effort: effort ?? "",
        notice: task?.notice,
        title: task ? (zh && task.label.zh) || task.label.en : zh ? "辅助模型" : "Auxiliary model",
        changeModel(value: string) {
          const route = routes.find((row) => row.value === value)?.route;
          return [{ op: "set", path: ["model"], value: route ?? value }, clear];
        },
        changeEffort(value: string) {
          return [value ? { op: "set", path: ["reasoningEffort"], value } : clear];
        },
      },
    ];
  });
}
