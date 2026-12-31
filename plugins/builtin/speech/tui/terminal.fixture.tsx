import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata } from "../meta";
import * as plugin from "../apply";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { createDshStore } from "../../../../client/shared/app-store";
import { TuiComposer } from "../../../../client/tui/ui/composer";
import { speech, inputBundle } from "../shared/speech-state";

mount(() => {
  const store = createDshStore({
    bootstrapJson: () =>
      JSON.stringify({
        runtime: { connected: true, profile: "test" },
        settings: { lang: "en", shortcuts: {}, colorScheme: "system" },
        sessions: [],
        terminals: [],
        workspaces: [],
        folders: [],
        pairedComputers: [],
        models: [],
        skills: [],
        shells: [],
        channels: [],
        presets: [],
        permissions: [],
        remoteHosts: [],
      }),
    dispatch: () => JSON.stringify({ ok: true, value: null }),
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
  const notice = signal("");
  const sent = signal(false);
  const starts = signal(0);
  const cancels = signal(0);
  let route = "local";
  let complete: (value: { text: string }) => void;
  store.newDraft("/repo");
  store.management.bundles.set([
    {
      name: inputBundle,
      installed: true,
      enabled: true,
      rows: [],
      availability: "available",
      optional: true,
      removable: true,
      official: true,
    },
  ]);
  store.showNotice = (_title: string, message: string) => notice.set(message);
  store.sendPrompt = () => {
    sent.set(true);
    return false;
  };
  store.requestAsync = (async (action: string, params: Record<string, unknown>) => {
    if (action === "voice/catalog") {
      if (route === "offline") throw Error("offline");
      return {
        providers: [
          {
            id: "provider",
            name: "Test ASR",
            location: route === "cloud" ? "cloud" : "host-local",
            languages: ["auto", "zh"],
            preparation: { phase: route === "setup" ? "unprepared" : "ready" },
          },
        ],
        selection: { mode: "explicit", providerId: "provider", language: "zh" },
        maxAudioBytes: 64000,
        maxDurationSeconds: 2,
      };
    }
    if (action === "voice/inputAvailable") return route !== "denied";
    if (action === "voice/start") {
      starts.update((n) => n + 1);
      return (
        route === "local" &&
        params.providerId === "provider" &&
        params.location === "host-local" &&
        params.language === "zh"
      );
    }
    if (action === "voice/level") return { peak: 0.19, full: false };
    if (action === "voice/finish")
      return new Promise<{ text: string }>((resolve) => {
        complete = resolve;
      });
    if (action === "voice/cancel") return cancels.update((n) => n + 1);
    throw Error(action);
  }) as typeof store.requestAsync;
  startBuiltins(store, [{ metadata, ...plugin }]);
  const actions: Record<string, () => void> = {
    finish: () => complete({ text: " spoken " }),
    switch: () => store.newDraft("/other"),
    disable: () => store.management.bundles.set([]),
  };
  for (const key of ["local", "cloud", "setup", "denied", "offline"]) {
    actions[key] = () => {
      route = key;
      void speech(store).refreshInput();
    };
  }
  return (
    <View style={{ flex: 1 }}>
      <Each of={Object.keys(actions)}>
        {(key) => (
          <Button focusable={false} testID={key()} onPress={actions[key()]}>
            <Text>{key()}</Text>
          </Button>
        )}
      </Each>
      <Text>{`Start ${starts()} Cancel ${cancels()} Sent ${sent()}`}</Text>
      <Text>{notice()}</Text>
      <TuiComposer
        store={store}
        expanded={() => false}
        vimNormal={() => false}
        onToggleExpand={() => {}}
        onToggleVimNormal={() => {}}
        onCommandRoute={() => {}}
      />
    </View>
  );
});
