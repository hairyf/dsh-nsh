import { mount, signal, Text, View } from "nsh";
import { Button } from "../../components/gallery-ui/index";
import type { DshStore } from "../../shared/app-store";
import { LocalInstall } from "../pages/local-install";

mount(() => {
  const language = signal("en");
  const state = signal("idle");
  const exit = signal("");
  let attempts = 0, leaves = 0;
  const store = {
    settings: () => ({ lang: language() }),
    backend: { async localFootprint() {
      return JSON.stringify({ freeStorageBytes: 0, unpackedBytes: 512 * 1024 ** 2, totalMemoryBytes: 8 * 1024 ** 3 });
    } },
    pairedComputers: () => state() === "remote" ? [{ connected: true }] : [],
    runtime: () => ({ connected: ["remote", "ready"].includes(state()), dshBin: state() === "remote" ? "/remote/dsh" : null }),
    starting: () => state() === "busy",
    startupFailure: () => state() === "failed" ? { message: "Could not launch DSH\nToken: do-not-display" } : null,
    progress: () => ({ percent: 37, message: "Downloading components" }),
  } as unknown as DshStore;
  return <View style={{ flex: 1 }}>
    <If when={!exit()} else={<Text>{`${exit()}:${leaves}:${attempts}`}</Text>}>
      <LocalInstall store={store} onStart={() => { attempts++; state.set("busy"); }} onLeave={() => { leaves++; }}
        onBack={() => exit.set("back")} onSwitchRemote={() => exit.set("remote")} onDone={() => exit.set("done")} />
      <View style={{ flexDirection: "row" }}>
        <Button testID="zh" label="中文" onPress={() => language.set("zh-CN")} />
        <Button testID="remote" label="PC" onPress={() => state.set("remote")} />
        <Button testID="failure" label="Fail" onPress={() => state.set("failed")} />
        <Button testID="success" label="OK" onPress={() => state.set("ready")} />
      </View>
    </If>
  </View>;
});
