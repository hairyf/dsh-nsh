import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogTitle,
  inputLook,
} from "../../../../client/components/gallery-ui";
import { Dialog } from "../../../../client/components/native/dialog";
import { modalEscape } from "../../../../client/components/native/modal-escape";
import type { DshStore } from "../../../../client/shared/app-store";
import type {
  Remote,
  TransferDirection,
  TransferStatus,
} from "../../../../client/app/features/ssh-workspace/rpc";
import { describeFailure } from "../../../../client/app/features/ssh-workspace/workbench-state";
import { translator } from "../../../../client/app/pages/layout";

export interface TransferRequest {
  remote: Remote;
  direction: TransferDirection;
  path: string;
}

export function TransferDialog(p: {
  store: DshStore;
  request: TransferRequest;
  dismiss: () => void;
}) {
  const { remote, direction, path } = p.request;
  const t = translator(p.store);
  const upload = direction === "upload";
  const title = upload
    ? t("上传到远程主机", "Upload to remote host")
    : t("下载到本机", "Download to this computer");
  const local = signal("");
  const target = signal(path);
  const status = signal<TransferStatus | undefined>(undefined);
  const problem = signal("");
  const busy = signal(false);
  const cancelling = signal(false);
  const conflict = () => status()?.state === "conflict";
  const device = p.store.deviceScope();
  let disposed = false;
  const current = () => !disposed && !remote.closed() && p.store.deviceScope() === device;
  const cancel = (id: string) => remote.call("transferCancel", { id }).catch(() => {});
  function close() {
    if (!busy()) return p.dismiss();
    cancelling.set(true);
    const id = status()?.id;
    if (id) void cancel(id);
  }
  cleanup(() => {
    disposed = true;
    const id = status()?.id;
    if (busy() && id && !remote.closed()) void cancel(id);
  });
  modalEscape(() => true, close);
  const reset = () => {
    status.set(undefined);
    problem.set("");
  };
  async function choose(folder: boolean) {
    try {
      const file = folder
        ? await FileDialog.openFolder({ title })
        : await FileDialog.openFile({ title });
      if (!current() || !file || busy()) return;
      local.set(file);
      reset();
    } catch (error) {
      if (current()) problem.set(describeFailure(error, t));
    }
  }
  async function start() {
    if (!current() || busy() || !local().trim()) return;
    const version = conflict() ? status()?.version : undefined;
    reset();
    busy.set(true);
    cancelling.set(false);
    try {
      let progress = await remote.call("transferStart", {
        direction,
        localPath: local(),
        remotePath: target(),
        version,
      });
      if (!current() || cancelling()) await cancel(progress.id);
      while (current() && progress.state === "running") {
        status.set(progress);
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (!current()) return;
        progress = await remote.call("transferStatus", { id: progress.id });
      }
      if (!current()) return;
      status.set(progress);
      if (progress.state === "failed")
        throw Error(progress.error || t("传输失败", "Transfer failed"));
      if (progress.state === "done") {
        if (upload) remote.filesUpdated?.();
        p.store.showNotice(title, t("传输完成", "Transfer complete"));
        p.dismiss();
      }
    } catch (error) {
      if (current()) {
        const id = status()?.id;
        if (id) await cancel(id);
        if (current()) problem.set(describeFailure(error, t));
      }
    } finally {
      if (current()) busy.set(false);
    }
  }
  const caption = () => ({ fontSize: 12, color: colors.muted });
  const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 };
  const localTitle = upload
    ? t("本机文件或文件夹", "Local file or folder")
    : t("保存到本机文件夹", "Local destination folder");
  const remoteTitle = upload
    ? t("远程目标文件夹", "Remote destination folder")
    : t("远程文件或文件夹", "Remote file or folder");
  const label = () =>
    conflict()
      ? t("确认覆盖", "Overwrite")
      : problem()
        ? t("重试", "Retry")
        : upload
          ? t("上传", "Upload")
          : t("下载", "Download");
  return (
    <Dialog
      open
      animation="fade"
      role="dialog"
      accessibilityLabel={title}
      backdropStyle={backdrop()}
      closeOnEscape={!busy()}
      closeOnBackdropPress={!busy()}
      onOpenChange={({ open }) => {
        if (!open) close();
      }}
      style={{ margin: "auto", width: 540, maxWidth: "94%", maxHeight: "90%" }}
    >
      <View
        testID="ssh-transfer"
        style={{ ...dialogCard(), padding: 24, gap: 16, maxHeight: "100%" }}
      >
        <Text style={dialogTitle()}>{title}</Text>
        <Scroll
          style={{ flexShrink: 1 }}
          contentStyle={{ gap: 10, padding: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={caption()}>{remote.hostName + " · " + remote.root}</Text>
          <Text style={caption()}>{localTitle}</Text>
          <Input
            {...inputLook()}
            testID="ssh-transfer-local"
            value={local()}
            placeholder={localTitle}
            readonly={busy()}
            onChange={({ value }) => {
              local.set(value);
              reset();
            }}
          />
          <View style={row}>
            <If when={upload}>
              <Button
                variant="secondary"
                disabled={busy()}
                label={t("选择文件", "Choose file")}
                onPress={() => void choose(false)}
              />
            </If>
            <Button
              variant="secondary"
              disabled={busy()}
              label={t("选择文件夹", "Choose folder")}
              onPress={() => void choose(true)}
            />
          </View>
          <Text style={caption()}>{remoteTitle}</Text>
          <Input
            {...inputLook()}
            testID="ssh-transfer-remote"
            value={target()}
            readonly={busy()}
            placeholder={t("工作区根目录", "Workspace root")}
            onChange={({ value }) => {
              target.set(value);
              reset();
            }}
          />
          <If when={busy()}>
            <Text style={caption()}>
              {cancelling()
                ? t("正在取消…", "Cancelling…")
                : status()?.total
                  ? Math.floor((status()!.done * 100) / status()!.total) +
                    "% · " +
                    status()!.done +
                    " / " +
                    status()!.total +
                    " B"
                  : t("正在准备传输…", "Preparing transfer…")}
            </Text>
          </If>
          <If when={conflict()}>
            <Text style={{ ...caption(), color: colors.warn }}>
              {t(
                "此路径已存在，覆盖会替换其全部内容。",
                "This path exists. Overwrite replaces all its contents.",
              ) +
                "\n" +
                status()?.destination}
            </Text>
          </If>
          <If when={status()?.state === "cancelled"}>
            <Text style={caption()}>{t("传输已取消", "Transfer cancelled")}</Text>
          </If>
          <If when={problem()}>
            <Text style={{ ...caption(), color: colors.danger, userSelect: "text" }}>
              {problem()}
            </Text>
          </If>
        </Scroll>
        <View style={{ ...row, justifyContent: "flex-end" }}>
          <Button
            variant="secondary"
            testID="ssh-transfer-cancel"
            label={t("取消", "Cancel")}
            disabled={busy() && cancelling()}
            onPress={close}
          />
          <Button
            testID="ssh-transfer-submit"
            label={label()}
            disabled={busy() || !local().trim()}
            onPress={() => void start()}
          />
        </View>
      </View>
    </Dialog>
  );
}
