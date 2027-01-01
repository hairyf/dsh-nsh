import { cleanup, signal } from "nsh";
import type { DshStore } from "./app-store";
import { startupDetail } from "./startup-detail";

import type { InstallSource, DownloadSettings } from "./contracts/models";
type Translate = (zh: string, en: string) => string;

export function sourceTitle(source: string, t: Translate) {
  switch (source) {
    case "npm":
      return t("npm 官方源", "Official npm");
    case "npmmirror":
      return t("国内镜像 npmmirror", "npmmirror (China)");
    case "pypi":
      return "PyPI";
    case "node":
      return "nodejs.org";
    case "configured":
      return t("本机 npm 配置", "Local npm settings");
    case "custom":
      return t("自定义", "Custom");
    case "bundled":
      return t("离线安装包", "Bundled runtime");
    default:
      return t("自动", "Automatic");
  }
}

export function engineRecovery(store: DshStore, retry: () => void) {
  const t = (zh: string, en: string) => (store.settings().lang.startsWith("zh") ? zh : en);
  const mismatch = () => store.runtime().engineMismatch;
  const installation = () => store.runtime().installation;
  const tools = () => store.progress?.()?.stage.startsWith("tools");
  const installationTitle = () => {
    if (!store.starting()) return t("DSH 安装失败", "DSH installation failed");
    if (tools()) return t("正在准备本机运行环境", "Preparing local tools");
    return t("正在本机安装 DSH", "Installing DSH on this computer");
  };
  const source = () => {
    const info = installation();
    if (!info) return "";
    const version = tools() ? "" : "DSH " + info.version + " · ";
    const reason = !store.starting() ? startupDetail(store.startupFailure()?.message) : "";
    return version + sourceTitle(info.source, t) + (reason ? " · " + reason : "");
  };
  const offer = (value: InstallSource) =>
    !!installation() && value !== (installation()?.installSource ?? installation()?.source);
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
  async function switchSource(installSource: InstallSource, config?: DownloadSettings) {
    if (pending() || (!config && !offer(installSource))) return;
    const owner = store.deviceScope();
    pending.set(true);
    error.set("");
    try {
      await store.requestAsync<true>("runtime/environmentSource", { installSource, ...config });
      // The worker restarts only its in-flight download. Failed launches need
      // a fresh attempt, preserving the mode used by the user.
      if (
        !disposed &&
        store.deviceScope() === owner &&
        !store.starting() &&
        !store.runtime().connected &&
        store.startupFailure()
      )
        retry();
    } catch {
      if (!disposed && store.deviceScope() === owner)
        error.set(t("无法保存下载源，请重试。", "Could not save the download source. Try again."));
    } finally {
      if (!disposed) pending.set(false);
    }
  }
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
  return {
    mismatch,
    advice,
    canInstall,
    pending,
    install,
    error,
    installation,
    installationTitle,
    source,
    offer,
    switchSource,
  };
}
