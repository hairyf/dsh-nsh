import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../client/shared/app-store";
import { Shell } from "../../../../client/tui/layout/shell";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  Object.assign(snapshot.settings, { lang: "zh-CN", minimal: true, onboardingDone: true });
  snapshot.settings.sidePanel.open = false;
  const rule = { id: "a", kind: "rule", text: "使用 Bun", state: "pending" };
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, raw) {
      if (action !== "dsh/http") return ok([]);
      const { body } = JSON.parse(raw);
      if (body.action === "state") rule.state = body.value;
      const value =
        body.action === "scopes"
          ? [
              { id: "personal", kind: "personal", name: "" },
              { id: "workspace:w", kind: "workspace", name: "Demo" },
            ]
          : { rows: body.scope === "personal" ? [rule] : [], share: false, job: null, revision: 1 };
      return ok({ ok: true, value });
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "test",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  return <Shell store={store} />;
});
