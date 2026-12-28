import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "../shell/shell";

// Drive changes from the runtime without sending a prompt or starting a server.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  Object.assign(snapshot.settings, { lang: "en", colorScheme: "system", defaultModel: "fixture/model" });
  snapshot.models = [{ provider: "fixture", id: "model", label: "Model", efforts: [] }];
  const catalog = { models: snapshot.models, skills: [], presets: [], errors: [], selection: null, defaultPreset: null };
  snapshot.runtime.connected = true;
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  let retrySnapshot: unknown;
  let failSync = false;
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch: (action, payload) =>
      JSON.stringify(action === "sessions/get" && failSync ? { ok: false, error: "Connection lost" } : {
        ok: true,
        value:
          action === "settings/update"
            ? Object.assign(snapshot.settings, JSON.parse(payload))
            : action === "bootstrap"
              ? snapshot
              : action === "catalog/read"
                ? catalog
                : action === "sessions/get"
                  ? retrySnapshot
                  : null,
      }),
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
  store.activeSessionId.set("conversation");
  store.transcript.update(t => ({ ...t, sessionId: "conversation", title: "你好~" }));
  retrySnapshot = store.transcript();
  const interrupt = () => {
    failSync = false;
    retrySnapshot = { ...store.transcript(), turnError: "AUTH: 403 denied" };
    store.refreshActiveTranscript();
  };
  const draft = (lang: "zh-CN" | "en") => {
    store.updateSettings({ lang });
    store.newDraft();
  };
  const longTitle = () => {
    store.activeSessionId.set("conversation");
    store.transcript.update(chat => ({ ...chat, sessionId: "conversation", title: "项目规划与进度安排".repeat(30) }));
  };
  const approval = {
    eventId: "approval", sessionId: "conversation", clientId: "fixture", toolName: "Read",
    reason: "Review notes", callId: null, diffPreview: [], createdAt: 1,
  };
  const advance = () => {
    const chat = store.transcript();
    if (!chat.running) store.transcript.set({ ...chat, running: true });
    else if (!chat.workingActivity) store.transcript.set({ ...chat, workingActivity: "Reviewing notes" });
    else if (!chat.approvals.length) store.transcript.set({ ...chat, approvals: [approval] });
    else store.transcript.set({ ...chat, running: false, workingActivity: "", approvals: [] });
  };
  return <View style={{ flex: 1 }}>
    <Shell store={store} />
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Button testID="fixture-work" onPress={advance}>
        <Text>{store.transcript().approvals.length ? "Approval" : store.transcript().workingActivity ? "Activity" : store.transcript().running ? "Running" : "Idle"}</Text>
      </Button>
      <Button onPress={() => store.runtime.update(r => ({ ...r, connected: !r.connected }))}><Text>Toggle link</Text></Button>
      <Button onPress={() => store.starting.update(value => !value)}><Text>Start</Text></Button>
      <Button onPress={() => store.syncing.update(value => !value)}><Text>Sync</Text></Button>
      <Button onPress={() => store.syncError.set("timeout")}><Text>Fail sync</Text></Button>
    </View>
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Button testID="fixture-zh" onPress={() => draft("zh-CN")}><Text>ZH</Text></Button>
      <Button testID="fixture-en" onPress={() => draft("en")}><Text>EN</Text></Button>
      <Button testID="fixture-long" onPress={longTitle}><Text>Long</Text></Button>
      <Button onPress={interrupt}><Text>Interrupt</Text></Button>
      <Button onPress={() => { failSync = true; store.refreshActiveTranscript(); }}><Text>Offline</Text></Button>
      <Button onPress={() => store.showNotice("Upload failed", "Long detail ".repeat(50).trim(), "error")}><Text>Toast</Text></Button>
    </View>
  </View>;
});
