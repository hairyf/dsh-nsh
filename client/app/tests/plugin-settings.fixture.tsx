import { Button } from "nsh/base";
import { mount, signal, Text, windowSize } from "nsh";
import { appPlugins } from "../../../plugins/adapt/app";
import type { AppPluginAdapter } from "../../../plugins/adapt/types";
import type { DshStore } from "../../shared/app-store";
import { createManagement } from "../../shared/management";
import { Plugins } from "../pages/extensions";

mount(() => {
  const configured = signal(false),
    current = signal("");
  const names = ["test-config", "test-optional", "test-bundled"];
  const plugins = names.map((name, index): AppPluginAdapter => ({
    mountPoints: ["app.configuration"],
    meta: {
      id: name,
      packageName: name,
      icon: "puzzle",
      title: { zh: name, en: name },
      description: { zh: name, en: name },
    },
    configuration: {
      ...(index === 0
        ? { configured }
        : index === 2
          ? { bundled: true, configured: () => undefined }
          : {}),
      render: (p) => (
        <Button
          testID="settings-save"
          onPress={() => {
            if (index === 0) configured.set(!configured());
            p.back();
          }}
        >
          <Text>{`Save ${name}`}</Text>
        </Button>
      ),
    },
  }));
  (appPlugins as AppPluginAdapter[]).splice(0, appPlugins.length, ...plugins);
  const settings = () => ({ lang: "en" });
  const management = createManagement({
    snapshot: { settings: settings() },
    callAsync: async () => [],
    requestAsync: async (action: string, args?: { registry?: string }) =>
      action === "plugins/registries" ? { registry: "https://registry.npmjs.org/", fallbackRegistries: ["https://registry.npmmirror.com/"] } :
      action === "plugins/inspect" ? { status: "accepted", kind: "registry", name: "example", version: "1.2.3", bundle: true, registry: args?.registry } :
      action === "plugins/bundles"
        ? names.map((name, index) => ({
            name,
            rows: [],
            installed: index !== 2,
            enabled: index !== 2,
            official: index === 2,
          }))
        : [],
  } as unknown as Parameters<typeof createManagement>[0]);
  const store = {
    settings,
    runtime: () => ({ connected: true }),
    deviceScope: () => '["local","","default"]', workspaces: () => [],
    transcript: () => ({ cwd: "/packages" }), requestAsync: async () => [],
    management,
  } as unknown as DshStore;
  return (
    <Plugins
      store={store}
      compact={windowSize().width < 840}
      configuration={current}
      configure={(id) => current.set(id)}
      navigate={() => {}}
    />
  );
});
