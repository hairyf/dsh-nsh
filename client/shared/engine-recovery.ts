import { cleanup, signal } from "nsh";
import type { DshStore } from "./app-store";

export function engineRecovery(store: DshStore, retry: () => void) {
  const t = (zh: string, en: string) => (store.settings().lang.startsWith("zh") ? zh : en);
  const mismatch = () => store.runtime().engineMismatch;
  const pending = signal(false);
  const error = signal("");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const advice = () => {
    const issue = mismatch();
    if (!issue) return "";
    const current = issue.installed ?? t("版本未知", "unknown version");
    const { required, baseline } = issue;
    if (issue.explicit)
      return t(
        `DSH_BIN 指向 DSH ${current}。请将它指向 ${required}（例如 ${baseline}），或取消设置后重试。`,
        `DSH_BIN points to DSH ${current}. Point it to ${required} (such as ${baseline}) or unset it and retry.`,
      );
    return t(
      `检测到 DSH ${current}，当前应用支持 ${required}。可为本应用单独安装 ${baseline}，或自行切换到兼容版本后重试。`,
      `Detected DSH ${current}. This app supports ${required}. Install ${baseline} for this app only, or switch to a compatible version and retry.`,
    );
  };
  const canInstall = () => mismatch()?.explicit === false;
  async function install() {
    if (pending() || store.starting() || !canInstall()) return;
    pending.set(true);
    error.set("");
    const owner = store.deviceScope();
    try {
      await store.requestAsync<true>("runtime/updateUseBaseline");
      if (!disposed && store.deviceScope() === owner && !store.runtime().connected) retry();
    } catch {
      if (!disposed)
        error.set(
          t(
            "无法选择兼容版本，请重试。",
            "Could not select a compatible version. Retry the check.",
          ),
        );
    } finally {
      pending.set(false);
    }
  }
  return { mismatch, advice, canInstall, pending, install, error };
}
