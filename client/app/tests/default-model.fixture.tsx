import { mount, signal, Text, View } from "nsh";
import { compactWindow } from "../utils/geometry";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { PersonalSettingsPage } from "../pages/directory";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  Object.assign(snapshot.settings, { lang: "zh-CN", defaultModel: "a/first", defaultEffort: "high" });
  snapshot.runtime.connected = true;
  snapshot.sessions = [];
  snapshot.models = [{ provider:"a", id:"first", label:"First", efforts:["high"] },
    { provider:"deepseek-official", id:"group/flash", label:"DeepSeek Flash", efforts:["low"] }];
  const result = signal("");
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch: (action, args) => {
      if (action === "dsh/rpc") {
        const request = JSON.parse(args);
        if (request.method === "models/catalog")
          return JSON.stringify({
            ok: true,
            value: {
              groups: [{ id: "a", name: "Provider A", models: [
                { id: "path/model", name: "Model A", reasoning: { efforts: [{ id: "high", name: "High" }] } },
              ] }],
              failures: [],
              auxiliaryAutomatic: "primary",
              auxiliarySlots: [
                {
                  settingsNs: "auxiliary-model-session-title",
                  label: { zh: "会话标题", en: "Titles" },
                  defaultModel: "auxiliary",
                },
              ],
            },
          });
        if (request.method === "settings/describe")
          return JSON.stringify({
            ok: true,
            value: {
              writable: true,
              namespaces: [
                { ns: "auxiliary-model", revision: 0, value: { model: "automatic" } },
                { ns: "auxiliary-model-session-title", revision: 3, value: {} },
              ],
            },
          });
        if (request.method === "settings/mutate") {
          const { ns, ops, expectedRevision } = request.args;
          const value = ops[0].value;
          const selected = typeof value === "object" ? value.provider + "/" + value.model : value;
          result.set([ns, expectedRevision, selected, ...ops.slice(1).map((op: {op:string}) => op.op)].join(":"));
          return JSON.stringify({
            ok: true,
            value: { ns, revision: 4, value: ops.length === 1 ? { model: { provider: "a", model: "path/model" }, reasoningEffort: value } : { model: value } },
          });
        }
      }
      if (action === "settings/update") {
        const patch = JSON.parse(args);
        result.set(`${patch.defaultModel}:${patch.defaultEffort}`);
        return JSON.stringify({ ok: true, value: { ...snapshot.settings, ...patch } });
      }
      if (action === "sessions/selectModel") result.set("session changed");
      return JSON.stringify({ ok: true, value: null });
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
  store.activeSessionId.set("existing");
  store.transcript.update(t=>({...t,model:"first"}));
  return <View style={{flex:1}}><PersonalSettingsPage compact={compactWindow()} store={store} navigate={()=>{}}/>
    <Text>{result()}|{store.currentModel()?.id}</Text></View>;
});
