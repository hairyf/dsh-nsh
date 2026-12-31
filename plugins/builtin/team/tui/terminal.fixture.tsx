import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../client/shared/app-store";
import type { TranscriptItem } from "../../../../client/shared/domain-types";
import { Shell } from "../../../../client/tui/layout/shell";
import { team } from "../meta";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.runtime.dshPid = 1;
  snapshot.sessions = [];
  Object.assign(snapshot.settings, {
    lang: "zh-CN",
    minimal: true,
    vimMode: false,
    onboardingDone: true,
  });
  snapshot.settings.sidePanel.open = false;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  let enabled = true;
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, payload) {
      if (action === "plugins/list")
        return ok([
          {
            moduleName: team.packageName,
            entryId: "agent-team",
            enabled: true,
            fiberPhase: "active",
          },
        ]);
      if (action === "team/update") {
        enabled = JSON.parse(payload).enabled;
        return ok({ ok: true, defaultSaved: true });
      }
      if (action === "sessions/get") {
        const current = store.transcript();
        return ok({
          ...current,
          title: enabled ? "Enabled" : "Disabled",
          team: { ...current.team, enabled },
        });
      }
      return ok([]);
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
  store.activeSessionId.set("main");
  store.transcript.update((state) => ({
    ...state,
    sessionId: "main",
    title: "Enabled",
    team: { ...state.team, enabled, lastUsed: true },
    items: [
      {
        id: "first",
        seq: 1,
        role: "user",
        text: "Hello",
        timestamp: Date.now(),
        turn: 1,
        tools: [],
        attachments: [],
        dshUiBlocks: [],
        dshAppBlocks: [],
      } as unknown as TranscriptItem,
    ],
  }));
  return <Shell store={store} />;
});
