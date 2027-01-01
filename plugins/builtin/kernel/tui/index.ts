import { kernelFor } from "../shared/runtime";
import type { DshStore, TuiPluginAdapter } from "@dsh-nsh/extensions";
import { thirdKernelMeta } from "../meta";
import { chooseDraft } from "../shared/draft";
import { usable } from "../shared/picker";
import type { TuiOverlayChoice as Choice } from "@dsh-nsh/extensions";

function choices(store: DshStore, close: () => void): Choice[] {
  const picker = kernelFor(store);
  const t = (en: string, zh: string) => store.settings().lang === "zh-CN" ? zh : en;
  const result: Choice[] = [];
  const generation = store.draftGeneration();
  const draft = (id: string | null) => {
    if (generation === store.draftGeneration()) chooseDraft(store, id);
  };
  const target = picker.target();
  if (!picker.busy() && !picker.error()) {
    if (!picker.kernels().length) result.push({ label: t("No kernels found", "未检测到内核") });
    else if (target && picker.kernels().some(k => k.id === target && usable(k) && !k.models.length)) {
      result.push({ label: t("No models found", "暂无模型") });
    }
  }
  for (const row of picker.rows(close, draft, store.sessionProvider())) {
    result.push(row);
    if (row.id === "error") {
      const failed = picker.failedSelection();
      const token = picker.generation();
      result.push({ label: t("Retry", "重试"), run: () => {
        if (token !== picker.generation()) return;
        if (failed) return picker.select(failed.sessionId, failed.choice, close, token);
        return target ? picker.refreshModels(target) : picker.load(true);
      } });
    }
    const k = picker.kernels().find(item => item.id === row.id);
    if (!k || usable(k)) continue;
    const install = k.installJob;
    const login = k.loginJob;
    const installing = install && ["starting", "downloading", "output", "retrying", "verifying"].includes(install.stage);
    const signingIn = login && ["starting", "waiting", "submitting"].includes(login.state);
    if (installing || signingIn) {
      const route = installing ? "install" : "auth";
      if (installing && install.progressText) result.push({ label: install.progressText });
      if (signingIn && login.code) result.push({ label: login.code });
      if (signingIn && login.url) result.push({ label: login.url });
      if (!installing && login?.state === "waiting" && login.acceptsCode && login.loginId) {
        const loginId = login.loginId;
        const label = login.method === "api-key" ? t("Enter API key", "输入 API 密钥") : t("Enter authorization code", "输入授权码");
        result.push({ label: k.name + " · " + label, secret: {
          valid: () => !picker.busy() && picker.available() && picker.kernels().includes(k)
            && k.loginJob?.loginId === loginId && k.loginJob.state === "waiting" && !!k.loginJob.acceptsCode,
          submit: code => picker.manage(k, "auth", "submit", { code }),
        } });
      }
      result.push({ label: `${k.name} · ${t("Check status", "检查状态")}`, run: () => picker.manage(k, route, "status") });
      result.push({ label: `${k.name} · ${t("Cancel", "取消")}`, run: () => picker.manage(k, route, "cancel") });
      continue;
    }
    const error = install?.error || login?.error;
    if (error) result.push({ label: error });
    if (!k.installed && k.install?.supported) {
      result.push({ label: `${t("Install", "安装")} ${k.name}`, confirm: true, run: () => picker.manage(k, "install", "start") });
    } else if (k.installed && k.auth === "unknown") {
      const label =
        k.authError === "network" ? t("Re-detect", "重新检测") : t("Check sign-in", "检查登录");
      result.push({ label: `${k.name} · ${label}`, run: () => picker.load("auth", k.id) });
    } else if (k.installed) {
      result.push({ label: `${k.name} · ${t("Sign in", "登录")}`, run: () => picker.manage(k, "auth", "login") });
    }
  }
  return result;
}

export const thirdKernelTuiPlugin = {
  meta: thirdKernelMeta,
  mountPoints: [],
  overlay: { id: "plugin:kernel", drafts: true, choices },
} satisfies TuiPluginAdapter;
