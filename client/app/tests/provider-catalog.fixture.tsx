import { host, mount, signal, Text, View } from "nsh";
import { createDshStore, type NativeBackendLike } from "../../shared/app-store";
import { extensionAPI } from "../../inject/extension-host";
import { ModelSettings } from "../features/chat/composer-dock";
import { Palette } from "../ui/palette";

mount(() => {
  const writes = signal("");
  const settings = {
    lang: "en",
    colorScheme: "system",
    defaultModel: "primary/start",
    defaultPermission: "ask",
    defaultEffort: "",
  };
  const route = "Demo.Cloud";
  const models = [
    { provider: "primary", id: "start", label: "Start", efforts: [] },
    ...["chat", "vector", "video", "disabled"].map((id) => ({
      provider: route,
      id,
      label: id + " @ Demo",
      efforts: [],
    })),
  ];
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () =>
      JSON.stringify({
        settings,
        runtime: { connected: true, profile: "demo", dshPid: 1 },
        models,
        skills: [],
        sessions: [],
        terminals: [],
        workspaces: [],
        presets: [],
        permissions: [],
        folders: [],
        shells: [],
        channels: [],
        remoteHosts: [],
      }),
    dispatch(action: string, raw: string) {
      if (action === "catalog/read")
        return ok({
          models: [],
          selection: null,
          presets: [],
          skills: [],
          pending: !host.params.timeout,
          errors: host.params.timeout ? ["Provider timed out"] : [],
        });
      if (action === "settings/update") {
        const params = JSON.parse(raw);
        writes.set("Selected " + params.defaultModel);
        return ok({ ...settings, ...params });
      }
      if (action === "providers/list") return ok({ providers: [], revision: 1 });
      return ok(null);
    },
  } as NativeBackendLike);
  const id = "org.example.catalog";
  Object.assign(store.management, {
    pluginDiscovery: () => "ready",
    localExtensions: { grants: () => ({ [id]: { package: "demo", root: "key" } }) },
    bundles: () => [{ name: "demo", installed: true, enabled: true, dshNsh: { id, root: "key" } }],
    plugins: () => [],
  });
  extensionAPI(store).onEnabled(id, (ctx) => {
    ctx.slots.register(
      {
        name: "settings.models.provider-card",
        key: route,
        provider: {
          name: "Demo Studio",
          defaultEnabled: true,
          configured: () => true,
          models: () => [
            { id: "chat", name: "Chat", enabled: true, capability: "chat" },
            {
              id: "vector",
              name: "Vector",
              enabled: false,
              capability: "embedding",
              readOnly: true,
            },
            { id: "video", name: "Video", enabled: true, capability: "video" },
            { id: "disabled", name: "Disabled", enabled: false, capability: "chat" },
          ],
        },
      },
      () => null,
    );
  });
  void store.readCatalog(true);
  return (
    <View style={{ flex: 1 }}>
      <Text>{writes()}</Text>
      <Text>{store.models().map(store.modelKey).join(",")}</Text>
      <ModelSettings store={store} />
      <Palette store={store} close={() => store.overlay.set(null)} />
    </View>
  );
});
