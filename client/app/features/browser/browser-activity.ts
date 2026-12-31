import type { DshStore } from "../../../shared/app-store";
import type { DetailLayout } from "../../shell/detail-layout";

type Activity = {
  id: string;
  childId: string;
  intention: string;
  thinking?: boolean;
  reasoning?: boolean;
};

export function watchBrowserActivity(
  store: DshStore,
  sessionId: string,
  progress: DetailLayout["browserProgress"],
  options: {
    idleDelay: () => number;
    reveal: () => void;
    record?: (activity: Activity) => void;
  },
) {
  let disposed = false;
  let last = "";
  async function check() {
    let delay = options.idleDelay();
    try {
      const { pendingId, activity } = await store.requestAsync<{
        pendingId?: string | null;
        activity?: Activity | null;
      }>("dsh/http", {
        method: "POST",
        path: "/api/browser-agent/next",
        body: { sessionId, peek: true },
      });
      if (disposed || store.activeSessionId() !== sessionId) return;
      const id = activity?.id || pendingId;
      const prev = progress();
      if (!id) {
        if (prev) progress.set(null);
        return;
      }
      const thinking = !!activity?.thinking || !activity?.intention;
      const reasoning = activity?.reasoning === true;
      const text =
        activity?.intention?.trim() ||
        prev?.text ||
        (store.settings().lang === "zh-CN" ? "打开浏览器" : "Opening browser");
      const pending = pendingId || "";
      const childId = activity?.childId || "";
      delay = thinking ? 150 : 100;
      if (activity) options.record?.(activity);
      if (
        prev?.id !== id ||
        prev.childId !== childId ||
        prev.text !== text ||
        prev.pending !== pending ||
        prev.thinking !== thinking ||
        prev.reasoning !== reasoning
      ) {
        progress.set({ id, childId, text, thinking, reasoning, pending });
      }
      if (last !== id && !store.overlay()) {
        last = id;
        options.reveal();
      }
    } catch {
      delay = Math.max(1000, delay);
    } finally {
      if (!disposed) timer = setTimeout(check, delay);
    }
  }
  let timer = setTimeout(check, 0);
  return () => {
    disposed = true;
    clearTimeout(timer);
  };
}
