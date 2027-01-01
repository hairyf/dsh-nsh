import { host, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { extensionAPI } from "../../inject/extension-host";
import type { DshStore } from "../../shared/app-store";
import { Providers } from "../pages/providers";
import { ModelSettings } from "../features/chat/composer-dock";

mount(() => {
  const installed = signal(true);
  const saved = signal<boolean | undefined>(undefined);
  const id = "org.example.provider";
  const store = {
    engineReady: () => true,
    starting: () => false,
    deviceScope: () => "test",
    runtime: () => ({ connected: true, profile: "test", dshPid: 1 }),
    activeSessionId: () => "demo-session",
    transcript: () => ({ backend: "dsh", model: "example-model" }),
    currentModel: () => ({ provider: "example", id: "example-model", efforts: ["low", "high"] }),
    sending: () => false,
    syncing: () => false,
    settings: () => ({ lang: "en" }),
    showNotice: (_: string, reason: string) => {
      throw Error(reason);
    },
    readCatalog() {},
    request: () => ({ status: "signed-out" }),
    async requestAsync(action: string, params: { path: string }) {
      if (action === "providers/oauthList")
        return {
          providers: host.params.authorized
            ? [{ id: "chatgpt", available: true, authorized: true, enabled: true, models: [] }]
            : [],
        };
      if (action === "providers/list")
        return {
          revision: 1,
          providers: [
            {
              id: "existing",
              displayName: "Personal gateway",
              enabled: false,
              protocol: "openai-completions",
              baseURL: "https://example.invalid/v1",
              models: [],
            },
          ],
        };
      if (action === "extensions/http") return { status: 200, body: { path: params.path } };
      throw Error(action);
    },
    management: {
      pluginDiscovery: () => "ready",
      localExtensions: { grants: () => ({ [id]: { package: "demo", root: "key" } }) },
      bundles: () => [
        { name: "demo", installed: true, enabled: installed(), dshNsh: { id, root: "key" } },
      ],
      plugins: () => [],
    },
  } as unknown as DshStore;
  const result = signal("");
  const selected = signal(true);
  extensionAPI(store).onEnabled(id, (ctx) => {
    if (host.params.preset) {
      const key = "chatgpt";
      ctx.slots.register(
        {
          name: "settings.models.provider-card",
          key,
          provider: {
            name: "Demo cloud",
            defaultEnabled: true,
            models: () => [
              {
                id: "catalog",
                name: "Reference",
                capability: "embedding",
                enabled: false,
                readOnly: true,
              },
            ],
            refreshModels: () => {
              result.set("Reloaded demo");
            },
          },
        },
        () => <Text>Demo card</Text>,
      );
      ctx.slots.register({ name: "settings.models.provider-detail", key }, () => (
        <Text>Demo detail</Text>
      ));
    }
    ctx.slots.register(
      { name: "conversation.input.model.options", id: "demo-group", order: -20 },
      (props) => (
        <Button
          testID="demo-group"
          disabled={props.locked}
          onPress={() => props.openPane?.({ key: "demo-group", title: "Group" })}
        >
          <Text>Group</Text>
        </Button>
      ),
    );
    ctx.slots.register({ name: "conversation.input.model.options", id: "demo-other" }, () => (
      <Text>Other</Text>
    ));
    ctx.slots.register({ name: "conversation.input.model.pane", key: "demo-group" }, (props) => (
      <Button
        testID="demo-option"
        disabled={props.locked}
        onPress={() => {
          result.set("Selected " + props.sessionId);
          props.dismiss?.();
        }}
      >
        <Text>Standard</Text>
      </Button>
    ));
    ctx.slots.register(
      {
        name: "settings.models.provider-card",
        key: "existing",
        provider: { name: "Override", defaultEnabled: true },
      },
      () => <Text>Wrong identity</Text>,
    );
    ctx.slots.register(
      {
        name: "settings.models.provider-card",
        key: "sample",
        provider: { name: "Sample", defaultEnabled: false },
      },
      ({ provider }) => (
        <Text>{(provider as { enabled: boolean }).enabled ? "Sample on" : "Sample off"}</Text>
      ),
    );
    ctx.slots.register(
      {
        name: "settings.models.provider-card",
        key: "example",
        provider: {
          name: "Example",
          description: "Remote demo provider",
          defaultEnabled: true,
          enabled: saved,
          setEnabled: (value) => {
            saved.set(value);
          },
          models: () => [
            { id: "demo", name: "Example model", capability: "chat", enabled: selected() },
          ],
          saveModels: (models) => {
            selected.set(models[0].enabled);
          },
          refreshModels: () => {
            selected.set(true);
          },
        },
      },
      () => <Text>{saved() === false ? "Paused" : "Available"}</Text>,
    );
    ctx.slots.register({ name: "settings.models.provider-detail", key: "example" }, (props) => (
      <Button
        testID="load-example"
        onPress={async () => {
          const provider = props.provider as { provider: string };
          const { path } = await ctx.request<{ path: string }>("/" + provider.provider + "/status");
          result.set("Loaded " + path);
        }}
      >
        <Text>Load</Text>
      </Button>
    ));
  });
  return (
    <View style={{ flex: 1 }}>
      <Button testID="registration" onPress={() => installed.set(!installed())}>
        <Text>Toggle plugin</Text>
      </Button>
      <Text>{result()}</Text>
      <ModelSettings store={store} />
      <Providers store={store} compact={false} navigate={() => {}} />
    </View>
  );
});
