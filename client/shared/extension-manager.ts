import { signal } from "nsh";
import type { connectBridge } from "./bridge";
import type { Bundle } from "./contracts/management";

interface Host {
  install(bytes: Uint8Array): Promise<void>;
  uninstall(id: string): Promise<void>;
}
interface Grant {
  package: string;
  root: string;
  certified: boolean;
  revoked: boolean;
}
interface Artifact {
  id: string;
  root: string;
  data: string;
}
export function extensionManager(
  bridge: ReturnType<typeof connectBridge>,
  scope: () => () => boolean,
  chinese: () => boolean,
) {
  const t = (cn: string, en: string) => (chinese() ? cn : en);
  const backend = bridge.backend;
  let host: Host | undefined;
  const grants = signal<Record<string, Grant>>({});
  const pending = signal(false);
  function reload() {
    if (backend?.extensionGrants) grants.set(JSON.parse(backend.extensionGrants()));
  }
  function bind(next: Host) {
    host = next;
    try {
      reload();
    } catch (error) {
      if (!String(error).includes("unavailable")) bridge.showNotice("NSH", String(error), "error");
    }
    return () => {
      host = undefined;
    };
  }
  function grant(name: string) {
    return Object.entries(grants()).find(([, value]) => !value.revoked && value.package === name);
  }
  async function install(bundle: Bundle) {
    const expected = bundle.dshNsh;
    if (!expected || pending() || !host || !backend.approveExtension) return;
    const current = scope();
    pending.set(true);
    try {
      const file = await bridge.requestAsync<Artifact>("plugins/extension", { name: bundle.name });
      if (!current()) return;
      if (!file || file.id !== expected.id || file.root !== expected.root)
        throw Error(t("扩展已变化，请刷新。", "Extension changed. Refresh and try again."));
      const previous = grant(bundle.name);
      const bytes = await backend.approveExtension(
        bundle.name,
        file.id,
        file.root,
        file.data,
        chinese(),
      );
      if (!bytes.length) return;
      let installed = false;
      try {
        if (!current() || !host) return;
        await host.install(bytes);
        installed = true;
      } finally {
        // Engine verification needs the grant while staging. Keep an existing
        // working version authorized if an update fails.
        if (!installed && !previous) backend.revokeExtension?.(file.id);
        reload();
      }
      if (current())
        bridge.showNotice(bundle.name, t("已安装本机扩展", "Installed on this device"), "success");
    } catch (error) {
      if (current()) bridge.showNotice(bundle.name, String(error), "error");
    } finally {
      pending.set(false);
    }
  }
  async function revoke(name: string) {
    const entry = grant(name);
    if (!entry || !host || !backend.revokeExtension) return;
    const [id] = entry;
    try {
      backend.revokeExtension(id);
      reload();
      await host.uninstall(id);
      bridge.showNotice(
        name,
        t(
          "已撤销信任，请重启应用清空已加载的模块。",
          "Trust revoked. Restart to clear loaded modules.",
        ),
      );
    } catch (error) {
      bridge.showNotice(name, String(error), "error");
    }
  }
  return { bind, grant, grants, pending, install, revoke };
}
