import { Text, View } from "nsh";
import { Input, Menu } from "nsh/base";
import { Dialog } from "../../../components/native/dialog";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  inputLook,
  menuPopup,
} from "../../../components/gallery-ui";
import { modalEscape } from "../../../components/native/modal-escape";
import { Action, Separator, Tool } from "../sessions/controls";
import { note, row } from "../workspace/parts";
import { dirty, tabId, type Document } from "../ssh-workspace/buffers";
import type { RemoteFiles } from "../ssh-workspace/workbench-state";
import { MergeDialog } from "./merge-dialog";

export function DocumentActions(p: { s: RemoteFiles }) {
  const { s } = p;
  const { t, current } = s;
  const title = (d: Document) =>
    d.path +
    (d.kind === "server"
      ? t("（服务器版本）", " (server)")
      : dirty(d)
        ? t("（未保存）", " (unsaved)")
        : "");
  const changed = () => !!current() && dirty(current()!);
  return (
    <View style={{ ...row, gap: 4 }}>
      <If when={current()?.kind === "file"}>
        <Button
          testID="ssh-save"
          size="small"
          variant={changed() ? "primary" : "ghost"}
          label={changed() ? t("保存", "Save") : t("已保存", "Saved")}
          disabled={!changed() || s.busy()}
          onPress={s.save}
        />
      </If>
      <If when={current()?.kind === "server"}>
        <Text style={note()}>{t("服务器版本（只读）", "Server (read-only)")}</Text>
      </If>
      <Menu
        {...menuPopup()}
        align="end"
        trigger={
          <Tool
            compact
            name="ellipsis"
            testID="ssh-file-actions"
            label={t("文件操作", "File actions")}
          />
        }
      >
        <If when={current()}>
          <If when={current()?.kind === "file"}>
            <If when={changed()}>
              <Action
                testID="ssh-compare-file"
                label={t("对比并合并", "Compare and merge")}
                disabled={s.busy()}
                onSelect={s.compare}
              />
            </If>
            <Action
              testID="ssh-save-copy"
              label={t("另存为新文件", "Save a copy")}
              disabled={s.busy()}
              onSelect={() => s.copy(current()!)}
            />
            <Action
              testID="ssh-server-version"
              label={t("查看服务器版本", "View server version")}
              disabled={s.busy()}
              onSelect={() => s.open(current()!.path, "server")}
            />
          </If>
          <Action
            testID={"ssh-close-tab-" + current()?.path}
            label={t("关闭文件", "Close file")}
            disabled={s.busy()}
            onSelect={() => s.close(current()!)}
          />
          <If when={s.docs().length > 1}>
            <Separator />
          </If>
        </If>
        <If when={!current() || s.docs().length > 1}>
          <Each of={s.docs()} key={tabId}>
            {(d) => (
              <Action
                testID={"ssh-switch-" + tabId(d())}
                label={title(d())}
                checked={s.selected() === tabId(d())}
                disabled={s.busy()}
                onSelect={() => s.select(d())}
              />
            )}
          </Each>
        </If>
      </Menu>
    </View>
  );
}

export function FilePrompt(p: { s: RemoteFiles; active: boolean }) {
  const { s } = p;
  const { t } = s;
  const op = s.prompt()!;
  const action = op.action;
  if (action === "merge") return <MergeDialog s={s} active={p.active} op={op} />;
  const needsName = ["new", "mkdir", "rename", "copy"].includes(action);
  const destructive = ["delete", "close", "reload"].includes(action);
  const title = () =>
    ({
      new: t("新建文件", "New file"),
      mkdir: t("新建文件夹", "New folder"),
      rename: t("重命名", "Rename"),
      delete: op.folder
        ? t("删除空文件夹", "Delete empty folder")
        : t("删除远程文件", "Delete remote file"),
      close: s.remote.closed()
        ? t("放弃未保存的更改？", "Discard unsaved changes?")
        : t("关闭前保存更改？", "Save changes before closing?"),
      reload: t("放弃编辑并重新加载？", "Discard edits and reload?"),
      copy: t("另存为新文件", "Save a copy"),
    })[action];
  const submit = () =>
    ({
      new: t("创建", "Create"),
      mkdir: t("创建", "Create"),
      rename: t("重命名", "Rename"),
      delete: t("删除", "Delete"),
      close: t("放弃编辑", "Discard"),
      reload: t("重新加载", "Reload"),
      copy: t("另存为", "Save copy"),
    })[action];
  const valid = () => !needsName || (!!s.destination() && s.destination() !== op.path);
  const description = () => {
    if (action === "delete")
      return op.folder
        ? t(
            "只会删除空文件夹。此操作无法撤销。",
            "Only empty folders can be deleted. This cannot be undone.",
          )
        : t("将从服务器永久删除此文件。", "This file will be permanently deleted from the server.");
    if (action === "copy")
      return t(
        "在同一目录创建副本，原文件的编辑将被保留。",
        "Create a copy in this folder and keep the original draft.",
      );
    return "";
  };
  const location = () => s.remote.root.replace(/\/$/, "") + "/" + op.path;
  modalEscape(() => p.active, s.dismiss, true);
  return (
    <Dialog
      open={p.active}
      animation="fade"
      accessibilityLabel={title()}
      backdropStyle={backdrop()}
      closeOnEscape={!s.busy()}
      closeOnBackdropPress={!s.busy()}
      closeOnSwipe={false}
      onOpenChange={({ open }) => {
        if (!open && p.active) s.dismiss();
      }}
      style={{ width: 440, maxWidth: "94%", margin: "auto" }}
    >
      <View testID="ssh-confirm-dialog" style={{ ...dialogCard(), gap: 12 }}>
        <Text style={dialogTitle()}>{title()}</Text>
        <Text
          style={{ ...dialogText(), userSelect: "text", fontFamily: "monospace", numberOfLines: 4 }}
        >
          {location()}
        </Text>
        <If when={description()}>
          <Text style={dialogText()}>{description()}</Text>
        </If>
        <If when={needsName}>
          <Input
            autoFocus
            testID="ssh-filename"
            value={s.input()}
            accessibilityLabel={title()}
            readonly={s.busy()}
            placeholder={
              action === "mkdir" ? t("文件夹名称", "Folder name") : t("新名称", "New name")
            }
            onChange={({ value }) => s.input.set(value)}
            onSubmit={s.confirm}
            {...inputLook()}
          />
          <If when={s.input() && !s.destination()}>
            <Text style={{ ...note(), color: colors.warn }}>
              {t("请输入不含路径分隔符的有效名称。", "Enter a name without path separators.")}
            </Text>
          </If>
        </If>
        <If when={s.error()}>
          <Text
            style={{ ...dialogText(), color: colors.danger, numberOfLines: 5, userSelect: "text" }}
          >
            {s.error()}
          </Text>
        </If>
        <View style={{ ...row, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Button
            label={t("取消", "Cancel")}
            variant="secondary"
            disabled={s.busy()}
            onPress={s.dismiss}
          />
          <Button
            label={submit()}
            testID="ssh-confirm"
            variant={destructive ? "danger" : "primary"}
            busy={s.busy() && action !== "close"}
            disabled={!valid() || s.busy() || (s.remote.closed() && action !== "close")}
            onPress={s.confirm}
          />
          <If when={action === "close" && !s.remote.closed()}>
            <Button
              testID="ssh-save-close"
              label={t("保存并关闭", "Save and close")}
              busy={s.busy()}
              onPress={s.saveAndClose}
            />
          </If>
        </View>
      </View>
    </Dialog>
  );
}
