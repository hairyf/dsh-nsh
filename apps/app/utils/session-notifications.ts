import { Notifications } from "nsh";
import type { DshStore } from "../../../shared/app-store";

const prefix = "session:";

export function listenForSessionNotifications(
  store: DshStore,
  open: (id: string) => void,
  isViewing: (id: string) => boolean,
) {
  let permissionRequest: Promise<string> | undefined;
  let disposed = false;
  const stop = store.onSessionDone(async session => {
    const skip = () => disposed || !store.settings().notificationsEnabled || isViewing(session.id);
    try {
      if (session.parentSessionId || skip()) return;
      let permission: string = await Notifications.permission();
      if (permission === "default" && !skip()) {
        permissionRequest ??= Notifications.requestPermission().finally(() => { permissionRequest = undefined; });
        permission = await permissionRequest;
      }
      if (permission !== "granted" || skip()) return;
      const zh = store.settings().lang === "zh-CN";
      const name = session.title.trim() || (zh ? "新会话" : "New conversation");
      await Notifications.show({
        id: prefix + session.id,
        title: "DeepSeek Harness",
        body: (zh ? "会话已完成：" : "Agent finished: ") + name,
      });
    } catch {
      // Unsupported platforms and denied permissions must not interrupt a turn.
    }
  });
  const off = Notifications.on("press", ({id}) => {
    if (!id.startsWith(prefix)) return;
    const sessionId = id.slice(prefix.length);
    if (store.sessions().some(row => row.id === sessionId && !row.parentSessionId)) open(sessionId);
  });
  return () => { disposed = true; stop(); off(); };
}
