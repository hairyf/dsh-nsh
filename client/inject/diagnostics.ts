import type { DshStore } from "../shared/app-store";
import type { PluginMeta } from "./types";

export function pluginActivationIssue(
  store: Pick<DshStore, "management">,
  meta: PluginMeta,
  zh: boolean,
  steps = false,
) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const bundle = store.management.bundles().find((b) => b.name === meta.packageName);
  const host = bundle?.rows.find((row) => row.rowId === meta.hostRowId);
  const entry = host?.entryId
    ? store.management.plugins().find((row) => row.entryId === host.entryId)
    : undefined;
  if (steps) {
    if (!host || !entry || bundle?.error)
      return t(
        "在插件管理中检查安装，重启 DSH 后重新检查",
        "Check installation in Plugins, restart DSH and check again",
      );
    if (!entry.enabled)
      return t(
        "在插件管理中启用主插件，再重新检查",
        "Enable the main plugin in Plugins, then check again",
      );
    if (entry.fiberPhase === "failed")
      return t(
        "安装与 DSH 兼容的插件及依赖，重启 DSH 后重新检查",
        "Install compatible plugin dependencies, restart DSH and check again",
      );
    return t("等待主插件启动后重新检查", "Check again after startup");
  }
  if (bundle?.availability === "missing") return t("未找到插件包", "Package missing");
  if (bundle?.error) return t("插件包错误：", "Bundle error: ") + bundle.error.code;
  if (!host) return t("缺少主插件声明", "Main plugin not declared");
  if (!entry) return t("主插件未挂载", "Main plugin not mounted");
  if (!entry.enabled) return t("主插件已停用", "Main plugin disabled");
  if (entry.fiberPhase === "failed") {
    const diagnostic =
      "diagnostic" in entry && typeof entry.diagnostic === "string" ? entry.diagnostic : "";
    // Never echo unfiltered Host diagnostics (paths, stack traces, credentials) into the menu.
    const missing =
      /The requested module '(@?[\w./-]+)' does not provide an export named '(\w+)'/.exec(
        diagnostic,
      );
    if (missing)
      return t(
        `${missing[1].split("/").pop()} 缺少 ${missing[2]}`,
        `${missing[1].split("/").pop()} lacks ${missing[2]}`,
      );
    return t("主插件加载失败", "Main plugin failed to load");
  }
  if (entry.fiberPhase === "loading" || entry.fiberPhase === "pending")
    return t("正在启动主插件", "Main plugin starting");
  return t("主插件未运行", "Main plugin not running");
}
