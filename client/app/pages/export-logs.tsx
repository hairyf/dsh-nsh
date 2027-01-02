import { mkdir, readdir, unlink, writeFile } from "fs/promises";
import process from "process";
import { appInfo, cleanup, platform, signal, View, type ViewRef } from "nsh";
import type { RpcResult } from "../../shared/domain-types";
import { pluginComponents } from "../../shared/plugin-catalog";
import { manifests } from "../../registry/manifests.generated";
import { FileDialog } from "nsh/desktop";
import { Share } from "nsh-extra";
import { Button } from "../../components/gallery-ui";
import { actionError } from "../ui/action-error";
import { showAppNotice } from "../ui/notice-toast";
import { type PageProps, SettingsRow, translator } from "./layout";

export type SaveLogs = (
  bytes: Uint8Array,
  active: () => boolean,
  anchor?: ViewRef,
) => Promise<boolean>;

const saveLogs: SaveLogs = async (bytes, active, anchor) => {
  const fileName = "dsh-nsh-logs-" + Date.now() + ".zip";
  if (platform.desktop) {
    const path = await FileDialog.saveFile({
      fileName,
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (!path || !active()) return false;
    await writeFile(path, bytes);
    return true;
  }
  if (!process.dataDir || !(await Share.available())) throw Error("logs/share-unavailable");
  const dir = process.dataDir + "/diagnostics-exports";
  await mkdir(dir, { recursive: true });
  // Android may return while the receiver is still reading the attachment.
  for (const file of await readdir(dir)) {
    const at = /^dsh-nsh-logs-([0-9]+)[.]zip$/.exec(file)?.[1];
    if (at && Date.now() - Number(at) > 86400000) await unlink(dir + "/" + file).catch(() => {});
  }
  const path = dir + "/" + fileName;
  let shared = false;
  try {
    if (!active()) return false;
    await writeFile(path, bytes);
    if (!active()) return false;
    shared = (await Share.show({ title: "DSH NSH", files: [path], anchor })).action === "shared";
    return shared;
  } finally {
    if (!shared) await unlink(path).catch(() => {});
  }
};

type Report = RpcResult<"runtime/environment">;

// Read only confirmed local snapshots. Never start the engine or poll a paired host for an export.
function context(store: PageProps["store"], report?: Report | null) {
  const info = appInfo();
  const management = store.management;
  const entries = management?.plugins?.() ?? [];
  const plugins =
    management?.pluginDiscovery?.() === "ready"
      ? management.bundles().flatMap((bundle) => {
          const rows = pluginComponents(bundle, entries, "en");
          const base = { package: bundle.name, version: bundle.version };
          if (!rows.length)
            return [
              {
                ...base,
                id: bundle.name,
                enabled: bundle.enabled,
                status: bundle.error ? "failed" : undefined,
              },
            ];
          return rows.map((row) => ({
            ...base,
            id: row.rowId || row.moduleName,
            enabled: row.enabled,
            status: row.fiberPhase ?? (row.enabled ? "inactive" : "disabled"),
          }));
        })
      : null;
  const builtin = management?.extensionStates
    ? manifests.map((meta) => {
        const name = meta.packages[0]?.packageName ?? meta.id;
        const status = management.extensionStates.get("builtin:" + meta.id) ?? "inactive";
        const enabled =
          management.builtins.control(name)?.enabled() ??
          (status === "active" || status === "failed");
        return { id: meta.id, version: info.version, enabled, status };
      })
    : null;
  return JSON.stringify({
    appVersion: info.version,
    build: info.build,
    tools: Object.fromEntries(report?.tools.map((tool) => [tool.name, tool.version]) ?? []),
    remote: store.deviceScope().startsWith('["remote"'),
    online: store.engineReady?.(),
    plugins,
    observedAt: management?.pluginObservedAt?.(),
    builtin,
  });
}

export function ExportLogs(
  p: Pick<PageProps, "store"> & { saveLogs?: SaveLogs; report?: () => Report | null },
) {
  const t = translator(p.store);
  const busy = signal(false);
  const scope = p.store.deviceScope();
  let disposed = false;
  let anchor: ViewRef | undefined;
  cleanup(() => {
    disposed = true;
  });
  const active = () => !disposed && p.store.deviceScope() === scope;
  async function run() {
    if (busy() || !active()) return;
    busy.set(true);
    try {
      const bytes = await p.store.backend.exportLogs?.(context(p.store, p.report?.()));
      if (!active()) return;
      if (!bytes?.length) throw Error("logs/unavailable");
      const saved = await (p.saveLogs ?? saveLogs)(bytes, active, anchor);
      if (saved && active()) {
        const notice = platform.desktop
          ? t("日志已保存", "Logs saved")
          : t("日志已分享", "Logs shared");
        showAppNotice(notice, "", "success");
      }
    } catch {
      if (active())
        actionError(
          "export-logs",
          t("日志导出失败，请重试。", "Could not export logs. Try again."),
          t,
        );
    } finally {
      if (active()) busy.set(false);
    }
  }
  return (
    <SettingsRow
      inline
      label={t("本机日志", "Device logs")}
      detail={t(
        "包含运行事件、版本和插件列表，已排除对话和凭据。",
        "Includes events, versions and plugins. Excludes chats and credentials.",
      )}
    >
      <View
        ref={(node) => {
          anchor = node;
        }}
      >
        <Button
          testID="export-logs"
          icon="download"
          label={t("导出日志", "Export logs")}
          variant="secondary"
          busy={busy()}
          onPress={() => void run()}
        />
      </View>
    </SettingsRow>
  );
}
