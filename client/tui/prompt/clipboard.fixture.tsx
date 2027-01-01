import { host, mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { BootstrapSnapshot } from "../../shared/domain-types";
import { Shell } from "../layout/shell";

// Use the real shell and editors while keeping the OS clipboard untouched.
mount(() => {
  const snapshot: BootstrapSnapshot = JSON.parse(new Backend().bootstrapJson());
  Object.assign(snapshot.settings, {
    lang: "zh-CN",
    minimal: false,
    vimMode: false,
    launchpad: !host.params.chat,
    shortcuts: {},
    defaultModel: "magpie/neartoken/deepseek-flash",
  });
  snapshot.models = [
    {
      id: "neartoken/deepseek-flash",
      provider: "magpie",
      label: "DeepSeek V4.1 Flash · NearToken",
      contextWindow: 64000,
      maxOutput: 8192,
      supportsReasoning: false,
      supportsVision: false,
      efforts: [],
    },
  ];
  snapshot.workspaces = [
    {
      id: "default",
      path: "/deepseek-harness/default-workspace",
      name: "default-workspace",
      execHostId: null,
      gitBranch: null,
      order: 0,
    },
  ];
  Object.assign(snapshot.settings.statusBar, { model: true, cwd: true, compact: true });
  snapshot.settings.sidePanel.open = false;
  snapshot.runtime.connected = false;
  snapshot.pairedComputers = [];
  let clipboard = "";
  let gatewayRunning = false;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      if (action === "remote/gatewayStart") gatewayRunning = true;
      if (
        action === "remote/gatewayStatus" ||
        action === "remote/gatewayStart" ||
        action === "remote/gatewayPair"
      ) {
        if (!gatewayRunning) return JSON.stringify({ ok: false, error: "gateway/unavailable" });
        return ok({
          pairing:
            action === "remote/gatewayPair"
              ? { link: "dnsh://pair?v=1&k=fixture&s=sample", expires: Date.now() + 60_000 }
              : null,
        });
      }
      if (action === "clipboard/writeText") {
        clipboard = JSON.parse(args).text;
        return ok(true);
      }
      if (action === "clipboard/paste") return ok({ text: clipboard });
      return ok(null);
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  return <Shell store={store} />;
});
