import { Button } from "nsh/base";
import { mount, signal, Text } from "nsh";
import { compactWindow } from "../utils/geometry";
import { dynamicApp } from "../../inject/dynamic";
import type { AppPluginAdapter } from "../../inject/app-types";
import type { DshStore } from "../../shared/app-store";
import { createManagement } from "../../shared/management";
import { Plugins } from "../pages/extensions";

mount(() => {
  const configured = signal(false),
    current = signal("");
  const names = ["test-config", "test-optional", "test-bundled"];
  const versions: Record<string, string> = {
    "test-config": "1.0.0",
    "test-optional": "1.0.0-beta+build.2",
    "test-bundled": "1.0.0+build-alpha.1",
    "test-legacy": "1.0.0-alpha.11",
  };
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
          ? { configured: () => undefined }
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
  const settings = () => ({ lang: "en" });
  const enabled = new Map(names.map((name) => [name, true]));
  enabled.set("test-provider", true);
  let mounted = false,
    active = false;
  let updated = false,
    releaseAttempts = 0,
    updateAttempts = 0;
  const management = createManagement({
    snapshot: { settings: settings() },
    callAsync: async () => [],
    requestAsync: async (
      action: string,
      args?: {
        spec?: string;
        id?: string;
        registry?: string;
        name?: string;
        enabled?: boolean;
        version?: string;
        current?: string;
      },
    ) => {
      if (action === "plugins/market")
        return [{ name: "example", installTarget: { spec: "example", version: "1.2.3" } }];
      if (action === "plugins/registries")
        return {
          registry: "https://registry.npmjs.org/",
          fallbackRegistries: ["https://registry.npmmirror.com/"],
        };
      if (action === "plugins/inspect")
        return {
          status: "accepted",
          kind: "registry",
          name: "example",
          version: args?.registry === "https://registry.npmmirror.com/" ? "1.2.3" : "1.0.0",
          bundle: true,
          registry: args?.registry,
        };
      if (action === "plugins/install") {
        if (args?.spec === "example@1.2.3" && args.registry === "https://registry.npmmirror.com/")
          return { application: "applied" };
        return { application: "failed", error: { diagnostic: "Unexpected install target" } };
      }
      if (action === "plugins/toggleBundle" && args?.name && typeof args.enabled === "boolean") {
        if (args.name === "test-provider") mounted = args.enabled;
        enabled.set(args.name, args.enabled);
        return { application: "applied" };
      }
      if (action === "plugins/list")
        return mounted
          ? [
              {
                entryId: "loader-entry",
                moduleName: "test-provider",
                enabled: active,
                fiberPhase: active ? "active" : undefined,
              },
            ]
          : [];
      if (action === "plugins/toggle" && args?.id === "loader-entry") {
        active = !!args.enabled;
        return { application: "applied" };
      }
      if (action === "plugins/bundles") {
        const packages = [...names, "test-legacy", "test-provider"].map((name, index) => ({
          name,
          rows:
            name === "test-provider"
              ? [
                  {
                    rowId: "ui-provider",
                    moduleName: name,
                    entryId: mounted ? "loader-entry" : undefined,
                  },
                ]
              : [],
          installed: index === 0 || index >= 3,
          removable: index === 0 || index === 3,
          enabled: enabled.get(name) ?? false,
          readOnlyReason: index === 2 ? "management-required" : undefined,
          official: index === 2,
          version: index === 3 && updateAttempts ? (updated ? "1.1.0" : undefined) : versions[name],
          availability: index === 1 || index === 2
            ? "installation"
            : index === 3 && updateAttempts && !updated ? "missing" : "profile",
          incompatible: index === 3 && !updated,
          update: index === 3 && updateAttempts && !updated ? undefined : "registry",
        }));
        return [
          ...packages,
          { name: "@deepseek-ai/dsh-experimental-tool-worktree", official: true, rows: [] },
          {
            name: "@deepseek-ai/dsh-web-app",
            official: true,
            enabled: true,
            rows: [
              {
                rowId: "ui-settings-shell",
                moduleName: "@deepseek-ai/dsh-client-ui-settings-shell",
              },
            ],
          },
          {
            name: "@deepseek-ai/dsh-experimental-plugin-market-bundle",
            official: true,
            enabled: true,
            meta: { title: "Custom indexes", description: "Browse plugins from a custom index." },
            rows: [{ rowId: "plugin-market", moduleName: "index" }],
          },
        ];
      }
      if (action === "plugins/checkUpdate") {
        if (
          !args?.name ||
          !["test-config", "test-legacy"].includes(args.name) ||
          args.current !== versions[args.name]
        )
          return null;
        return { name: args.name, current: args.current, version: "1.1.0", engine: "0.3.0-rc.2" };
      }
      if (action === "plugins/release") {
        if (args?.name === "test-config") return new Promise<string>(() => {});
        if (!releaseAttempts++) throw new Error("offline");
        return (
          "## Changes in " +
          args?.version +
          "\n\n" +
          "- **Improved** compatibility.\n".repeat(55) +
          "\n## End of notes"
        );
      }
      if (action === "plugins/update") {
        if (!updateAttempts++) return { application: "failed", error: { diagnostic: "Offline" } };
        updated = args?.version === "1.1.0" && args?.name === "test-legacy";
        return { application: "applied" };
      }
      return [];
    },
  } as unknown as Parameters<typeof createManagement>[0]);
  const store = {
    settings,
    engineReady: () => true,
    runtime: () => ({ connected: true }),
    deviceScope: () => '["local","","default"]',
    workspaces: () => [],
    transcript: () => ({ cwd: "/packages" }),
    requestAsync: async (action: string) => {
      if (action === "skills/inventory") return { items: [] };
      if (action === "skills/marketPage") return { items: [], next: {} };
      return [];
    },
    management,
  } as unknown as DshStore;
  for (const plugin of plugins) dynamicApp.add(plugin, store);
  return (
    <Plugins
      store={store}
      compact={compactWindow()}
      configuration={current}
      configure={(id) => current.set(id)}
      navigate={() => {}}
    />
  );
});
