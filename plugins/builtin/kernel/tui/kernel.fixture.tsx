import { effect, mount, signal, Text, View } from "nsh";
import { getActiveTuiPlugins } from "../../../../client/inject/tui";
import { startTuiBuiltins } from "../../../../client/registry/tui";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../client/shared/app-store";
import type { BootstrapSnapshot } from "../../../../client/shared/domain-types";
import { TuiOverlayHost } from "../../../../client/tui/ui/overlays";

mount(() => {
  const snapshot: BootstrapSnapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.settings.lang = "en";
  snapshot.runtime.connected = true;
  const receipt = signal("none");
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      if (action !== "dsh/http") return JSON.stringify({ ok: true, value: null });
      const { path, body } = JSON.parse(args);
      if (path === "/api/third-kernel/backends") return JSON.stringify({ ok: true, value: { kernels: [
        { id: "codex", name: "Codex", installed: true, auth: "ok", models: [
          { id: "m", name: "Model", reasoningEfforts: [{ id: "high", name: "High" }] },
        ] },
        { id: "claude", name: "Claude", installed: false, auth: "missing", install: { supported: true }, models: [] },
        { id: "agy", name: "Antigravity", installed: true, auth: "missing", models: [],
          loginJob: { loginId: "fixture-job", method: "paste-code", state: "waiting", acceptsCode: true } },
      ] } });
      if (path === "/api/third-kernel/auth") {
        if (body.kernelId !== "agy" || body.action !== "submit" || body.loginId !== "fixture-job") throw Error("Unexpected login job");
        if (body.code === "invalid") {
          receipt.set("agy/rejected");
          return JSON.stringify({ ok: false, error: "Authorization rejected" });
        }
        if (body.code !== "fixture-code") throw Error("Unexpected submission");
        receipt.set("agy/submit");
        return JSON.stringify({ ok: true, value: { kernel: { id: "agy", name: "Antigravity", installed: true, auth: "ok", models: [] } } });
      }
      if (path === "/api/third-kernel/install") {
        receipt.set(`${body.kernelId}/${body.action}`);
        return JSON.stringify({ ok: true, value: { kernel: { id: "claude", name: "Claude", installed: false,
          auth: "missing", installJob: { stage: "starting" }, models: [] } } });
      }
      if (path !== "/api/third-kernel/select") throw Error(path);
      receipt.set(`${body.sessionId}/${body.kernelId}/${body.model}/${body.reasoningEffort}`);
      return JSON.stringify({ ok: true, value: { ok: true, provider: "third-kernel-codex", model: "m" } });
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.management.plugins.set([{ entryId: "kernel", moduleName: "dsh-third-kernel", enabled: true }]);
  store.activeSessionId.set("first");
  startTuiBuiltins(store);
  let opened = false;
  effect(() => {
    if (
      opened ||
      !getActiveTuiPlugins(store).some((plugin) => plugin.overlay?.id === "plugin:kernel")
    )
      return;
    opened = true;
    queueMicrotask(() => {
      if (!store.sendPrompt("/kernel")) throw Error("Missing kernel command");
    });
  });
  return <View class="flex-1">
    <Text>{receipt()}</Text>
    <Text>{`${store.draftSetup().model?.provider}/${store.draftSetup().model?.model}/${store.draftSetup().model?.reasoningEffort}`}</Text>
    <Button testID="open-draft" onPress={() => {
      store.newDraft();
      store.chooseSetup({model:{provider:"local",model:"prior",reasoningEffort:"high"}});
      store.sendPrompt("/kernel");
    }}><Text>Draft</Text></Button>
    <Button testID="reopen" onPress={() => store.sendPrompt("/kernel")}><Text>Open</Text></Button>
    <Button testID="switch-session" onPress={() => store.activeSessionId.set("second")}><Text>Switch</Text></Button>
    <If when={store.overlay() !== null}>
      <TuiOverlayHost store={store} rows={() => 35} onClose={() => store.overlay.set(null)} onScene={() => {}} onSelectPanel={() => {}} />
    </If>
  </View>;
});
