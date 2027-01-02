import { cleanup, computed, effect, linkedSignal, signal } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RpcResult, TranscriptState } from "../../../../client/shared/domain-types";
import type { SideActivity } from "./rpc";

export function useSideHistory(store: DshStore, visible: () => boolean) {
  const error = signal("");
  const loading = signal(false);
  const host = computed(() =>
    JSON.stringify([store.runtime().connected, store.runtime().dshPid, store.deviceScope()]),
  );
  let version = 0;
  const sessions = linkedSignal((): SideActivity[] => {
    visible();
    store.activeSessionId();
    host();
    return [];
  });

  async function refresh() {
    const sessionId = store.activeSessionId();
    const token = ++version;
    error.set("");
    if (!visible() || !sessionId || !store.runtime().connected) {
      sessions.set([]);
      loading.set(false);
      return;
    }
    loading.set(true);
    try {
      const result = await store.requestAsync<RpcResult<"btw/list">>("btw/list", { sessionId });
      if (version !== token) return;
      sessions.set(
        result.sessions.filter(
          (s) => s.origin === "side" && s.parentSessionId === sessionId && s.id !== sessionId,
        ),
      );
    } catch (e) {
      if (version === token) error.set(String(e));
    } finally {
      if (version === token) loading.set(false);
    }
  }

  effect(() => {
    visible();
    store.activeSessionId();
    host();
    const token = ++version;
    queueMicrotask(() => {
      if (token === version) void refresh();
    });
  });
  cleanup(() => {
    version++;
  });
  return { sessions, error, loading, refresh };
}

// A cold follow returns snapshot-pending until the Host has replayed the log.
export async function readSideConversation(
  store: DshStore,
  sessionId: string,
  current: () => boolean,
) {
  const deadline = Date.now() + 10000;
  while (current()) {
    try {
      return await store.requestAsync<TranscriptState>("sessions/get", { sessionId });
    } catch (e) {
      if (!String(e).includes("session/snapshot-pending") || Date.now() >= deadline) throw e;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
}

export function sideError(e: unknown, t: (zh: string, en: string) => string) {
  const message = e instanceof Error ? e.message : String(e);
  if (message.includes("session/fork-unavailable")) {
    return t(
      "当前会话还没有开始的轮次，请先在主对话中发一条消息。",
      "Send a message in the main conversation before starting a side conversation.",
    );
  }
  return message;
}
