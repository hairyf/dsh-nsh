import { mount, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { createDshStore } from "../shared/app-store";
import { TuiComposer } from "./ui/composer";

mount(() => {
  const searches = signal(0);
  const cwd = "/repo";
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify({
      runtime: { connected: true, profile: "test" }, settings: { lang: "en", shortcuts: {}, colorScheme: "system" },
      sessions: [], terminals: [], workspaces: [], folders: [], pairedComputers: [], models: [],
      skills: [], shells: [], channels: [], presets: [], permissions: [], remoteHosts: [],
    }),
    dispatch(action, args) {
      const params = JSON.parse(args);
      const ok = (value: unknown) => JSON.stringify({ ok: true, value });
      if (action !== "files/search") return ok(null);
      if (params.cwd !== cwd) throw Error("Wrong workspace");
      searches.update(n => n + 1);
      return ok([{ path: "alpha.ts", isDir: false }]);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "test", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.newDraft(cwd);
  const switchDevice = () => {
    store.activateDevice("paired");
    store.newDraft(cwd);
  };
  return (
    <View style={{ flex: 1 }}>
      <Button testID="remote" onPress={switchDevice}>
        <Text>Switch</Text>
      </Button>
      <Text>{`Searches: ${searches()}`}</Text>
      <Scroll testID="prompt-scroll" style={{ height: 14 * 16 }}>
        <TuiComposer
          store={store}
          expanded={() => false}
          vimNormal={() => false}
          onToggleExpand={() => {}}
          onToggleVimNormal={() => {}}
          onCommandRoute={() => {}}
        />
      </Scroll>
    </View>
  );
});
