import { DialogNotice } from "../../ui/notice-toast";
import { actionError } from "../../ui/action-error";
import { modalEscape } from "../../../components/native/modal-escape";
import { cleanup, List, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton, Dialog, Input } from "nsh/base";
import { backdrop, Button, colors, dialogCard, dialogText, dialogTitle, inputLook } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { FileEntry } from "../../../shared/domain-types";
import { feedback, Glyph, label, rowHeight, rowStyle, Tool } from "./controls";
import { displayPath, type Translate } from "./workspace-tree";

export interface Prompt {
  title: string;
  action: string;
  initial?: string;
  description?: string;
  details?: string;
  directory?: boolean;
  onConfirm: (value: string) => boolean | Promise<boolean>;
}

function parentPath(path: string) {
  const trimmed = path.replace(/[\\/]+$/, "");
  const end = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (end < 0 || (/^\\\\/.test(trimmed) && trimmed.split("\\").length <= 4)) return path;
  return trimmed.slice(0, end === 0 || (end === 2 && trimmed[1] === ":") ? end + 1 : end);
}

export function SidebarDialog(props: { prompt: Prompt; store: DshStore; t: Translate; close: () => void }) {
  const { prompt, store, t, close } = props;
  const draft = signal(prompt.initial ?? "");
  const dirs = signal<FileEntry[]>([]);
  const current = signal("");
  const problem = signal("");
  const busy = signal(false);
  modalEscape(() => true, () => { if (!busy()) close(); });
  let mounted = true;
  cleanup(() => { mounted = false; });
  const editing = prompt.initial !== undefined;
  const browse = (cwd: string) => {
    let files: FileEntry[];
    try { files = store.request<FileEntry[]>("files/list", { cwd }); }
    catch {
      problem.set(t("无法打开此目录，请检查路径或访问权限。", "Cannot open this directory. Check the path and permissions."));
      return false;
    }
    dirs.set(files.filter((entry) => entry.isDir));
    draft.set(cwd);
    current.set(cwd);
    problem.set("");
    return true;
  };
  if (prompt.directory && draft()) browse(draft());
  const submit = () => {
    if (busy()) return;
    const value = draft().trim();
    if (editing && !value) return;
    if (prompt.directory && current() !== value && !browse(value)) return;
    busy.set(true);
    setTimeout(async () => {
      if (!mounted) return;
      const previousNotice = store.notice();
      let confirmed = false;
      try { confirmed = await prompt.onConfirm(value); }
      catch (error) {
        if (mounted) { busy.set(false); actionError("sidebar-confirm", String(error), t); }
        return;
      }
      if (!mounted) return;
      if (confirmed) {
        close();
      } else {
        busy.set(false);
        if (store.notice() === previousNotice) {
          actionError("sidebar-confirm", t("操作失败，请检查后重试。", "Could not complete this action. Please try again."), t);
        }
      }
    }, 0);
  };
  return (
    <Dialog open closeOnEscape={!busy()} closeOnBackdropPress={!busy()} closeOnSwipe={!busy()} animation="fade" role={editing ? "dialog" : "alertdialog"} accessibilityLabel={prompt.title}
      onOpenChange={({ open }) => { if (!open && !busy()) close(); }} backdropStyle={backdrop()}
      style={{ margin: "auto", width: prompt.directory ? 460 : 380, maxWidth: "90%", maxHeight: "90%" }}>
      <View style={{ ...dialogCard(), maxHeight: "100%" }}>
        <Text style={dialogTitle()}>{prompt.title}</Text>
        <If when={prompt.description}><Text style={dialogText()}>{prompt.description}</Text></If>
        <If when={prompt.details}>
          <Scroll style={{ maxHeight: 150 }}><Text style={dialogText()}>{prompt.details}</Text></Scroll>
        </If>
        <If when={editing}>
          <View class="flex-row items-center gap-1">
            <If when={prompt.directory}>
              <Tool name="arrow-up" label={t("上级目录", "Parent directory")} onPress={() => browse(parentPath(current() || draft()))} />
            </If>
            <Input testID="sidebar-prompt-input" value={draft()} autoFocus={!prompt.directory || !draft()}
              accessibilityLabel={prompt.title} placeholder={prompt.directory ? t("输入文件夹路径", "Enter folder path") : prompt.title}
              onChange={({ value }) => { draft.set(value); problem.set(""); }}
              onSubmit={() => prompt.directory ? browse(draft().trim()) : submit()}
              {...inputLook({ style: { flex: 1, minWidth: 0 } })} />
            <If when={prompt.directory}>
              <Tool name="chevron" label={t("转到目录", "Go to directory")} onPress={() => browse(draft().trim())} />
            </If>
          </View>
        </If>
        <If when={prompt.directory}>
          <List each={dirs()} estimatedItemSize={rowHeight} keyExtractor={(f) => f.path} style={{ height: 220, flexShrink: 1 }}>
            {(item) => (
              <BaseButton onPress={() => browse(displayPath(item().path))}
                style={rowStyle()} {...feedback()}>
                <Glyph name="folder" /><Text style={label()}>{item().name}</Text><Glyph name="chevron" size={16} />
              </BaseButton>
            )}
          </List>
        </If>
        <If when={problem()}><Text style={{ ...dialogText(), color: colors.danger }}>{problem()}</Text></If>
        <View class="flex-row justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={busy()} label={t("取消", "Cancel")} onPress={close} />
          <Button variant={editing ? "primary" : "danger"} busy={busy()} disabled={busy() || (editing && !draft().trim())} label={prompt.action} onPress={submit} />
        </View>
      </View>
      <DialogNotice />
    </Dialog>
  );
}
