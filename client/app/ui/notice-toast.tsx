import { cleanup, effect, platform, Scroll, signal, Text } from "nsh";
import { backdrop, Button, dialogCard, dialogText, dialogTitle } from "../../components/gallery-ui";
import { Dialog } from "../../components/native/dialog";
import { modalEscape } from "../../components/native/modal-escape";
import { dismissToast, toast, Toaster } from "../../components/gallery-ui/toast";
import type { DshStore, NoticeMessage } from "../../shared/app-store";
import type { Banner } from "../utils/session-notifications";

let channel: DshStore["notice"] | undefined;
let serial = 0;
// A native dialog has its own root. Mount the shared Gallery stack only in the topmost one.
const dialogs = signal<number[]>([]);
export function DialogNotice() {
  const id = ++serial;
  dialogs.update((ids) => [...ids, id]);
  cleanup(() => dialogs.update((ids) => ids.filter((value) => value !== id)));
  return (
    <If when={dialogs().at(-1) === id}>
      <Toaster />
    </If>
  );
}

export function showAppNotice(
  title: string,
  detail: string,
  level: NoticeMessage["level"] = "error",
) {
  channel?.set({ id: `action:${++serial}`, title, detail, level });
}

export function NoticeToast(p: {
  store?: Pick<DshStore, "notice"> & Partial<Pick<DshStore, "settings" | "backend">>;
  formatDetail?: (detail: string, zh: boolean) => string | undefined;
  banner?: () => Banner | null;
  clearBanner?: () => void;
}) {
  const notice = p.store?.notice ?? signal<NoticeMessage | null>(null);
  const details = signal<{ title: string; description?: string; close: string } | null>(null);
  const closeDetails = () => details.set(null);
  modalEscape(() => !!details(), closeDetails);
  channel = notice;
  const id = `app-notice:${++serial}`;
  cleanup(() => {
    if (channel === notice) channel = undefined;
    dismissToast(id);
  });
  effect(() => {
    const item = notice() ?? p.banner?.();
    if (item && !("open" in item) && item.level === "error")
      p.store?.backend?.clientEvent?.("ui/error");
    let cancelled = false;
    queueMicrotask(async () => {
      if (cancelled) return;
      if (!item) {
        dismissToast(id);
        return;
      }
      const zh = p.store?.settings?.().lang === "zh-CN";
      const detail =
        "open" in item ? item.body : (p.formatDetail?.(item.detail, zh) ?? item.detail);
      const description = detail && detail !== item.title ? detail : undefined;
      const close = zh ? "关闭" : "Close";
      const action =
        "open" in item
          ? zh
            ? "打开"
            : "Open"
          : platform.desktop
            ? undefined
            : zh
              ? "详情"
              : "Details";
      const choice = await toast({
        id,
        title: item.title,
        description,
        singleLine: platform.desktop,
        kind: "open" in item ? "info" : item.level,
        action,
        close,
      });
      if (cancelled) return;
      if ("open" in item) {
        if (item !== p.banner?.()) return;
        if (choice === action) item.open();
        else p.clearBanner?.();
      } else if (notice() === item) {
        if (choice && choice === action) details.set({ title: item.title, description, close });
        notice.set(null);
      }
    });
    return () => {
      cancelled = true;
    };
  });
  return (
    <>
      <If when={!dialogs().length}>
        <Toaster />
      </If>
      <If when={!!details()}>
        <Dialog
          open
          animation="fade"
          accessibilityLabel={details()?.title}
          backdropStyle={backdrop()}
          style={{ ...dialogCard(380), maxHeight: "80%" }}
          onOpenChange={({ open }) => {
            if (!open) closeDetails();
          }}
        >
          <Scroll testID="notice-details" style={{ flexShrink: 1 }} contentStyle={{ gap: 12 }}>
            <Text style={{ ...dialogTitle(), userSelect: "text" }}>{details()?.title}</Text>
            <If when={!!details()?.description}>
              <Text style={{ ...dialogText(), userSelect: "text" }}>{details()?.description}</Text>
            </If>
          </Scroll>
          <Button label={details()?.close ?? ""} onPress={closeDetails} />
          <DialogNotice />
        </Dialog>
      </If>
    </>
  );
}
