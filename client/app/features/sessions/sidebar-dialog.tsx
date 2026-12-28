import { DialogNotice } from "../../ui/notice-toast";
import { actionError } from "../../ui/action-error";
import { modalEscape } from "../../../components/native/modal-escape";
import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../../components/native/dialog";
import { Input } from "nsh/base";
import { backdrop, Button, dialogCard, dialogText, dialogTitle, inputLook } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { Translate } from "./workspace-tree";

export interface Prompt {
  title: string;
  action: string;
  initial?: string;
  description?: string;
  details?: string;
  onConfirm: (value: string) => boolean | Promise<boolean>;
}

export function SidebarDialog(props: { prompt: Prompt; store: DshStore; t: Translate; close: () => void }) {
  const { prompt, store, t, close } = props;
  const draft = signal(prompt.initial ?? "");
  const busy = signal(false);
  modalEscape(() => true, () => { if (!busy()) close(); });
  let mounted = true;
  cleanup(() => { mounted = false; });
  const editing = prompt.initial !== undefined;
  const submit = () => {
    if (busy()) return;
    const value = draft().trim();
    if (editing && !value) return;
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
      style={{ margin: "auto", width: 380, maxWidth: "90%", maxHeight: "90%" }}>
      <View style={{ ...dialogCard(), maxHeight: "100%" }}>
        <Text style={dialogTitle()}>{prompt.title}</Text>
        <If when={prompt.description}><Text style={dialogText()}>{prompt.description}</Text></If>
        <If when={prompt.details}>
          <Scroll style={{ maxHeight: 150 }}><Text style={dialogText()}>{prompt.details}</Text></Scroll>
        </If>
        <If when={editing}>
          <Input testID="sidebar-prompt-input" value={draft()} autoFocus
            accessibilityLabel={prompt.title} placeholder={prompt.title}
            onChange={({ value }) => draft.set(value)} onSubmit={submit} {...inputLook()} />
        </If>
        <View class="flex-row justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={busy()} label={t("取消", "Cancel")} onPress={close} />
          <Button variant={editing ? "primary" : "danger"} busy={busy()} disabled={busy() || (editing && !draft().trim())} label={prompt.action} onPress={submit} />
        </View>
      </View>
      <DialogNotice />
    </Dialog>
  );
}
