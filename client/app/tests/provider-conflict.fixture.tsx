import { mount, signal, Text, View } from "nsh";
import { Button } from "../../components/gallery-ui/index";
import type { DshStore } from "../../shared/app-store";
import type { Provider } from "../../shared/providers";
import { Providers } from "../pages/providers";
import { NoticeToast } from "../ui/notice-toast";

mount(() => {
  const device = signal("first");
  const status = signal("");
  let release: () => void = () => {};
  let revision = 1;
  const provider: Provider = {
    id: "openai",
    enabled: false,
    apiKeyEnv: "TEST_ONLY",
    baseURL: "https://example.invalid",
    protocol: "openai-completions",
    models: [],
  };
  const store = {
    starting: () => false,
    runtime: () => ({ connected: true, profile: "fixture" }),
    deviceScope: device,
    settings: () => ({ lang: "en" }),
    channels: () => [],
    request: () => ({ revision: 1, state: { status: "signed-out" } }),
    readCatalog() {},
    async requestAsync(action: string, args: { revision: number }) {
      if (action === "providers/oauthList") return { revision, providers: [] };
      if (action === "providers/list") {
        const row = device() === "first" ? provider : { ...provider, hasApiKey: false };
        return { revision, providers: [row] };
      }
      if (action === "providers/save") {
        if (args.revision === 1) {
          revision++;
          throw Error("配置已变化，请刷新后重试");
        }
        status.set("waiting " + args.revision);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { revision: 3, providers: [{ ...provider, hasApiKey: true }] };
      }
      throw Error("Unexpected request");
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1 }}>
      <NoticeToast />
      <Button label="Switch device" onPress={() => device.set("second")} />
      <Button label="Complete previous save" onPress={() => release()} />
      <Providers compact store={store} initialProvider="openai" navigate={() => {}} />
      <Text>{status()}</Text>
    </View>
  );
});
