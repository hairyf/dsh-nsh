import fs from "fs/promises";
import { Buffer } from "buffer";
import { cleanup, linkedSignal, platform } from "nsh";
import { Menu } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import type { FileTarget } from "../../../components/file-opener";
import { menuPopup } from "../../../components/gallery-ui";
import type { RpcResult } from "../../../shared/contracts/rpc";
import { previewError } from "../../../shared/file-preview";
import { registeredLocalWorkspace } from "../../../shared/workspace-access";
import { Action, Tool } from "../sessions/controls";
import type { DetailData } from "../workspace/parts";

export function FileActions(p: { model: DetailData; target: FileTarget | null }) {
  const { store, t } = p.model;
  const busy = linkedSignal(() => { void p.target; return false; });
  const canOpen = () => {
    const request = p.target?.request;
    if (!request) return false;
    return !("path" in request) || registeredLocalWorkspace(store, request.cwd ?? "");
  };
  let disposed = false;
  cleanup(() => { disposed = true; });

  async function perform(download: boolean) {
    const target = p.target;
    const request = target?.request;
    if (!target || !request || busy()) return;
    const device = store.deviceScope();
    const current = () => !disposed && target === p.target && device === store.deviceScope();
    busy.set(true);
    try {
      let notice = t("已用系统默认应用打开。", "Opened in the default app.");
      if (download) {
        const fileName = target.name.split(/[\\/]/).at(-1);
        const path = await FileDialog.saveFile({ fileName });
        if (!path || !current()) return;
        const result = await store.requestAsync<RpcResult<"files/download">>("files/download", request);
        if (!current()) return;
        await fs.writeFile(path, Buffer.from(result.data, "base64"));
        notice = t("文件已保存。", "File saved.");
      } else if ("path" in request) {
        const result = await store.requestAsync<RpcResult<"files/open">>("files/open", { ...request, preference: "external_app" });
        if (result.action === "revealed_in_file_manager")
          notice = t("已在系统文件管理器中显示。", "Shown in the file manager.");
        else if (result.action !== "opened_external") throw Error("files/open-failed");
      } else {
        if (!await store.requestAsync("files/openAttachment", request)) throw Error("files/open-failed");
      }
      if (current()) store.showNotice(target.name, notice);
    } catch (reason) {
      if (current()) store.showNotice(target.name, previewError(reason, t), "error");
    } finally {
      if (current()) busy.set(false);
    }
  }
  return <If when={platform.desktop && !!p.target?.request}>
    <Menu {...menuPopup()} align="end" trigger={
      <Tool compact name="ellipsis" testID="file-actions" disabled={busy()} label={t("文件操作", "File actions")} />
    }>
      <Action testID="file-download" label={t("下载原文件", "Download original")} onSelect={() => void perform(true)} />
      <If when={canOpen()}>
        <Action testID="file-open-system" label={t("用系统默认应用打开", "Open in default app")} onSelect={() => void perform(false)} />
      </If>
    </Menu>
  </If>;
}
