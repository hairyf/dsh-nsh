import { mount, signal } from "nsh";
import { extensionAPI } from "../../inject/extension-host";
import type { DshStore } from "../../shared/app-store";
import { TuiManagementScene } from "./management";

mount(() => {
  const id = "org.example.provider";
  const store = {
    engineReady: () => true,
    deviceScope: () => "fixture",
    runtime: () => ({ connected: true, profile: "fixture", dshPid: 1 }),
    settings: () => ({ lang: "en" }),
    overlay: () => null,
    channels: () => [],
    readCatalog() {},
    showNotice: (_: string, message: string) => {
      throw Error(message);
    },
    management: {
      observe() {},
      revision: () => null,
      pluginDiscovery: () => "ready",
      localExtensions: { grants: () => ({ [id]: { package: "demo", root: "key" } }) },
      bundles: () => [
        { name: "demo", installed: true, enabled: true, dshNsh: { id, root: "key" } },
      ],
      plugins: () => [],
    },
  } as unknown as DshStore;
  const enabled = signal<boolean | undefined>(undefined);
  extensionAPI(store).onEnabled(id, (ctx) => {
    ctx.slots.register(
      {
        name: "settings.models.provider-card",
        key: "example",
        provider: {
          name: "Example",
          defaultEnabled: true,
          enabled,
          setEnabled: (value) => {
            enabled.set(value);
          },
        },
      },
      () => null,
    );
  });
  return <TuiManagementScene store={store} scene={() => "providers"} onBack={() => {}} />;
});
