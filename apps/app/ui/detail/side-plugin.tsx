import { computed, effect, signal, Text, untracked, View } from "nsh";
import { Button, colors, Spinner } from "../../../../components/gallery-ui";
import type { DshStore } from "../../../../shared/app-store";
import type { RpcResult } from "../../../../shared/domain-types";
import { note, type DetailData } from "./parts";

type Phase = "checking" | "ready" | "missing" | "disabled" | "unavailable" | "installing" | "failed" | "restart" | "offline" | "approval" | "restricted" | "unknown";
const shared = new WeakMap<DshStore, ReturnType<typeof setup>>();

// Every open side tab uses the same host. Never launch duplicate installs.
function setup(store: DshStore) {
  const phase = signal<Phase>("checking");
  let host = "", version = 0;
  const identity = () => {
    const r = store.runtime();
    return JSON.stringify([r.profile, r.dshPid, r.dshUrl, r.safeMode, r.connected]);
  };
  async function check(force = false) {
    const key = identity();
    if (key === host && (phase() === "installing" || (!force && phase() !== "unknown"))) return;
    host = key;
    const token = ++version;
    if (!store.runtime().connected) return phase.set("offline");
    phase.set("checking");
    try {
      const info = await store.requestAsync<RpcResult<"btw/status">>("btw/status");
      if (token !== version || host !== identity()) return;
      phase.set(info.enabled ? "ready" : !info.canInstall ? "unavailable" : info.installed ? "disabled" : "missing");
    } catch {
      // An older host may support forking without exposing plugin management.
      if (token === version) phase.set("unknown");
    }
  }
  async function install() {
    if (host !== identity() || !["disabled", "missing", "failed"].includes(phase())) return;
    const token = ++version;
    phase.set("installing");
    try {
      const result = await store.requestAsync<RpcResult<"btw/install">>("btw/install");
      if (token !== version || host !== identity()) return;
      phase.set(!result.ok ? "failed" : result.restartRequired ? "restart" : "ready");
    } catch (e) {
      if (token !== version) return;
      const reason = String(e);
      phase.set(reason.includes("build-approval-required") ? "approval" : reason.includes("plugin-overridden") ? "restricted" :
        /local-profile-required|normal-profile-required/.test(reason) ? "unavailable" : "failed");
    }
  }
  const busy = () => store.starting() || store.sending() || store.transcript().running ||
    store.sessions().some(s => ["running", "waiting-approval", "waiting-question"].includes(s.state)) ||
    store.transcript().jobs.some(job => ["running", "pending"].includes(job.status));
  function restart() {
    if (phase() !== "restart" || busy() || host !== identity() || store.runtime().safeMode) return;
    if (store.stopRuntime()) store.ensureRuntime();
  }
  return { phase, identity, check, install, restart, busy };
}

export function useSidePlugin(store: DshStore) {
  const state = shared.get(store) ?? setup(store);
  shared.set(store, state);
  effect(() => {
    state.identity();
    untracked(() => void state.check());
  });
  return state;
}

export function SidePluginPrompt(p: { model: DetailData; state: ReturnType<typeof setup> }) {
  const { t } = p.model, { phase, check, install, restart, busy } = p.state;
  const message = computed(() => {
    switch (phase()) {
      case "checking": return t("正在检查旁问功能…", "Checking side chat…");
      case "installing": return t("正在安装并启用旁问插件…", "Setting up side chat…");
      case "disabled": return t("启用 DSH 官方旁问插件，即可在这里独立提问。", "Enable the official DSH side chat plugin to ask here.");
      case "missing": return t("安装 DSH 官方旁问插件，即可沿用主对话上下文，独立提问。", "Install the official DSH side chat plugin to ask separately with the main conversation’s context.");
      case "failed": return t("旁问插件安装或启用失败，请检查网络和插件权限后重试。", "Could not set up side chat. Check your connection and plugin permissions, then retry.");
      case "approval": return t("插件还需要构建授权，请在插件管理中审核后重新检查。", "Review pending build permissions in plugin management, then check again.");
      case "restricted": return t("当前配置限制了旁问插件，请调整插件设置后重新检查。", "Your profile overrides this plugin. Review plugin settings, then check again.");
      case "offline": return t("请先连接 DSH 内核。", "Connect to DSH first.");
      case "restart": return busy() ? t("旁问已安装。请等待运行中的任务结束后重启内核。", "Side chat installed. Wait for active tasks to finish before restarting.") : t("旁问已安装，重启内核后生效。", "Restart DSH to activate side chat.");
      default: return t("当前连接不允许安装插件，请在普通模式的本地内核中启用旁问。", "This connection cannot install plugins. Enable side chat on a local host in normal mode.");
    }
  });
  return <View style={{ alignItems: "center", maxWidth: 360, gap: 14 }}>
    <Text style={{ ...note(), textAlign: "center", fontSize: 14, lineHeight: 21 }}>{message()}</Text>
    <If when={phase() === "checking" || phase() === "installing"}><Spinner size={18} tint={colors.muted} /></If>
    <If when={["missing", "disabled", "failed"].includes(phase())}>
      <Button testID="side-install" label={phase() === "disabled" ? t("启用旁问", "Enable side chat") : phase() === "failed" ? t("重试", "Retry") : t("安装旁问插件", "Install side chat")} onPress={() => void install()} />
    </If>
    <If when={phase() === "restart"}><Button disabled={busy()} label={t("重启内核", "Restart DSH")} onPress={restart} /></If>
    <If when={["unavailable", "offline", "approval", "restricted"].includes(phase())}><Button variant="secondary" label={t("重新检查", "Check again")} onPress={() => void check(true)} /></If>
  </View>;
}
