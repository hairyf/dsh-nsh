import { cleanup, effect, signal, untracked } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type { SessionSummary } from "../../../../client/shared/contracts/models";
import type { GetApiSupermeshSessionRoleResponse } from "./apis/index.type";
import { resolveSessionRole, type SessionRoleEntry } from "./ui/session-role/role";

export function supermeshNotifications(store: DshStore) {
  const roles = signal<SessionRoleEntry[]>([]);
  effect(() => {
    const owner = store.deviceScope();
    const settings = store.settings();
    const muted = settings.notificationsEnabled && !settings.notificationPreferences?.supermesh;
    untracked(() => roles.set([]));
    if (!muted || !store.engineReady()) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const result = await store.requestAsync<GetApiSupermeshSessionRoleResponse>("dsh/http", {
          method: "GET",
          path: "/api/supermesh/session/role",
        });
        if (!disposed && owner === store.deviceScope()) roles.set(result.sessions);
      } catch {
        // Older hosts only expose the preset on the session summary.
      }
      if (!disposed) timer = setTimeout(refresh, 30000);
    }
    void refresh();
    cleanup(() => {
      disposed = true;
      clearTimeout(timer);
    });
  });
  return (row: SessionSummary) =>
    !!store.settings().notificationPreferences?.supermesh ||
    (row.preset !== "orchestrator" && !resolveSessionRole(row.id, roles(), row.preset));
}
