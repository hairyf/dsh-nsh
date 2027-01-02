import { mkdir, readdir, unlink, writeFile } from "fs/promises";
import process from "process";
import { cleanup, platform, signal, View, type ViewRef } from "nsh";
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

export function ExportLogs(p: Pick<PageProps, "store"> & { saveLogs?: SaveLogs }) {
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
      const bytes = await p.store.backend.exportLogs?.();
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
        "仅包含运行事件和版本信息，已排除对话和凭据。",
        "Runtime events and versions only. Excludes chats and credentials.",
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
