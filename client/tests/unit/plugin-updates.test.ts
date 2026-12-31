import { expect, mock, test } from "bun:test";

const preferences = new Map<string, string>();
mock.module("nsh", () => ({
  Storage: {
    getItem: async (key: string) => preferences.get(key) ?? null,
    async setItem(key: string, value: string) {
      preferences.set(key, value);
    },
  },
  signal<T>(value: T) {
    return Object.assign(() => value, {
      set(next: T) {
        value = next;
      },
      update(fn: (v: T) => T) {
        value = fn(value);
      },
    });
  },
  computed: (fn: () => unknown) => fn,
  effect: (fn: () => void) => fn(),
  batch: (fn: () => void) => fn(),
  lifecycle: () => "active",
}));
const { createManagement } = await import("../../shared/management");
const { extensionManager } = await import("../../shared/extension-manager");
mock.restore();

test("failed or stale installs drop new grants and failed upgrades keep the previous grant", async () => {
  const name = "sample-plugin";
  const id = "org.example.sample";
  const root = "test-root";
  const bundle = { name, dshNsh: { id, root } } as Parameters<
    ReturnType<typeof extensionManager>["install"]
  >[0];
  let current = true;
  let switchOnApproval = false;
  let approved = false;
  let fail = true;
  let attempts = 0;
  const manager = extensionManager(
    {
      backend: {
        extensionGrants: () =>
          JSON.stringify(
            approved ? { [id]: { package: name, root, certified: false, revoked: false } } : {},
          ),
        approveExtension: async () => {
          approved = true;
          if (switchOnApproval) current = false;
          return new Uint8Array([1]);
        },
        revokeExtension: () => {
          approved = false;
        },
      },
      requestAsync: async () => ({ id, root, data: "AQ==" }),
      showNotice() {},
    } as unknown as Parameters<typeof extensionManager>[0],
    () => () => current,
    () => false,
  );
  const dispose = manager.bind({
    async install() {
      attempts++;
      if (fail) throw Error("Installation failed");
    },
    async uninstall() {},
  });
  await manager.install(bundle);
  expect(approved).toBe(false);
  expect(manager.pending()).toBe(false);
  fail = false;
  await manager.install(bundle);
  expect(manager.grant(name)?.[0]).toBe(id);
  fail = true;
  await manager.install(bundle);
  expect(manager.grant(name)?.[0]).toBe(id);
  await manager.revoke(name);
  switchOnApproval = true;
  await manager.install(bundle);
  expect(attempts).toBe(3);
  expect(approved).toBe(false);
  expect(manager.grant(name)).toBeUndefined();
  dispose();
});

const update = { name: "sample-plugin", current: "1.0.0", version: "1.2.0", engine: "0.3.0-rc.2" };

function fixture() {
  const state = { installed: update.current, hold: Promise.resolve(), fail: false, missing: false };
  const requests: string[] = [];
  const management = createManagement({
    snapshot: { settings: { lang: "en" } },
    showNotice() {},
    async requestAsync(action: string, params: Record<string, unknown>) {
      requests.push(action);
      if (action === "plugins/bundles")
        return [
          {
            name: update.name,
            version: state.missing ? undefined : state.installed,
            availability: state.missing ? "missing" : "profile",
            enabled: false,
            installed: true,
            update: state.missing ? undefined : "registry",
            incompatible: state.installed === update.current,
            rows: [{ entryId: "entry" }],
          },
          { name: "local", installed: true, version: "1.0.0", rows: [] },
        ];
      if (action === "plugins/checkUpdate") {
        await state.hold;
        return params.current === update.current ? update : null;
      }
      if (action === "plugins/update") {
        expect(params).toMatchObject(update);
        if (state.fail) {
          state.missing = true;
          throw new Error("disconnected");
        }
        state.missing = false;
        state.installed = update.version;
        return { application: "applied" };
      }
      if (action === "plugins/release") return "## " + params.version;
      return [];
    },
  } as unknown as Parameters<typeof createManagement>[0]);
  return { management, state, requests };
}

test("incompatible bundles remain updateable without enabling them", async () => {
  const { management: m, requests, state } = fixture();
  await m.refresh("plugins");
  await m.checkPluginUpdates();
  expect(requests.filter((r) => r === "plugins/checkUpdate")).toHaveLength(1);
  expect(m.incompatiblePlugins()[update.name]).toBe(true);
  expect(await m.pluginChange("plugins/toggleBundle", { name: update.name, enabled: true })).toBe(
    false,
  );
  expect(await m.pluginChange("plugins/toggle", { id: "entry", enabled: true })).toBe(false);
  expect(requests).not.toContain("plugins/toggleBundle");
  expect(requests).not.toContain("plugins/toggle");
  expect(m.pluginUpdates()[update.name]).toEqual(update);
  expect(await m.pluginRelease(update)).toBe("## 1.2.0");
  state.fail = true;
  expect(await m.updatePlugin(update)).toBe(false);
  expect(m.installError()).toBe("disconnected");
  expect(m.bundles()[0].availability).toBe("missing");
  expect(m.pluginUpdates()[update.name]).toEqual(update);
  expect(requests.filter((r) => r === "plugins/update")).toHaveLength(1);
  state.fail = false;
  const pending = m.updatePlugin(update);
  expect(m.pendingInstall()?.update).toEqual(update);
  expect(await m.updatePlugin(update)).toBe(false);
  expect(await pending).toBe(true);
  expect(m.bundles()[0].enabled).toBe(false);
  expect(m.pluginUpdates()).toEqual({});
  expect(m.incompatiblePlugins()).toEqual({});
  expect(await m.updatePlugin(update)).toBe(false);
  expect(requests.filter((r) => r === "plugins/update")).toHaveLength(2);
});

test("late version checks cannot repopulate updates after a device switch", async () => {
  const { management: m, state } = fixture();
  let release!: () => void;
  state.hold = new Promise((resolve) => {
    release = resolve;
  });
  await m.refresh("plugins");
  const scan = m.checkPluginUpdates();
  m.resetDevice();
  release();
  await scan;
  expect(m.pluginUpdates()).toEqual({});
  expect(m.incompatiblePlugins()).toEqual({});
});
