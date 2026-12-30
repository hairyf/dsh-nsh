import { cleanup, effect, signal } from "nsh";
import { dismissToast, toast, Toaster } from "../../components/gallery-ui/toast";
import type { DshStore, NoticeMessage } from "../../shared/app-store";
import type { Banner } from "../utils/session-notifications";

let channel: DshStore["notice"] | undefined;
let serial = 0;
// A native dialog has its own root. Mount the shared Gallery stack only in the topmost one.
const dialogs = signal<number[]>([]);
export function DialogNotice() {
  const id = ++serial;
  dialogs.update(ids => [...ids, id]);
  cleanup(() => dialogs.update(ids => ids.filter(value => value !== id)));
  return <If when={dialogs().at(-1) === id}><Toaster/></If>;
}

export function showAppNotice(title: string, detail: string, level: NoticeMessage["level"] = "error") {
  channel?.set({id: `action:${++serial}`, title, detail, level});
}

export function NoticeToast(p: {
  store?: Pick<DshStore, "notice"> & Partial<Pick<DshStore,"settings">>;
  formatDetail?: (detail: string, zh: boolean) => string | undefined;
  banner?: () => Banner | null;
  clearBanner?: () => void;
}) {
  const notice = p.store?.notice ?? signal<NoticeMessage | null>(null);
  channel = notice;
  const id = `app-notice:${++serial}`;
  cleanup(() => {
    if (channel === notice) channel = undefined;
    dismissToast(id);
  });
  effect(() => {
    const item = notice() ?? p.banner?.();
    let cancelled = false;
    queueMicrotask(async () => {
      if (cancelled) return;
      if (!item) { dismissToast(id); return; }
      const zh = p.store?.settings?.().lang === "zh-CN";
      const detail =
        "open" in item ? item.body : (p.formatDetail?.(item.detail, zh) ?? item.detail);
      const action = "open" in item ? (zh ? "打开" : "Open") : undefined;
      const choice = await toast({id, title:item.title, description:detail && detail !== item.title ? detail : undefined,
        singleLine:true,
        kind:"open" in item ? "info" : item.level, action, close:zh ? "关闭" : "Close"});
      if (cancelled) return;
      if ("open" in item) {
        if (item !== p.banner?.()) return;
        if (choice === action) item.open();
        else p.clearBanner?.();
      } else if (notice() === item) notice.set(null);
    });
    return () => { cancelled = true; };
  });
  return <If when={!dialogs().length}><Toaster/></If>;
}
