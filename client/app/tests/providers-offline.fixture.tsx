import { mount, signal, View } from "nsh";
import { Button } from "../../components/gallery-ui/index";
import type { DshStore } from "../../shared/app-store";
import { Providers } from "../pages/providers";

mount(() => {
  const online = signal(false);
  const store = {
    settings: () => ({ lang: "zh-CN" }), starting: () => !online(),
    runtime: () => ({ connected: online(), profile: "fixture" }), channels: () => [],
    request: () => ({ revision: 1, state: { status: "signed-out" } }), call() {},
    async requestAsync(action: string) {
      if (!online()) throw Error("offline");
      return { revision: 1, providers: action === "providers/oauthList" ? [] : [{ id: "deepseek-custom", enabled: true, hasApiKey: true, baseURL: "https://example.invalid", models: [] }] };
    },
  } as unknown as DshStore;
  return <View style={{ flex: 1 }}><Button label="连接" onPress={() => online.set(true)} /><Providers store={store} compact={false} navigate={() => {}} /></View>;
});
