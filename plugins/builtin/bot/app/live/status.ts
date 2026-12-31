import { cleanup, computed, effect, signal } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { botApi } from "../../shared/api";
import type { VoicePrefs, VoiceStatus } from "../../shared/live/types";
import type { Translate } from "../contracts";

export function voiceStatus(store: DshStore, api: ReturnType<typeof botApi>, t: Translate) {
  const status = signal<VoiceStatus | undefined>(undefined);
  const pending = signal(false);
  const error = signal("");
  let ticket = 0;
  let disposed = false;
  const owner = computed(() =>
    JSON.stringify([store.deviceScope(), store.runtime().dshPid, store.engineReady()]),
  );
  cleanup(() => {
    disposed = true;
    ++ticket;
  });
  async function request(patch?: Partial<VoicePrefs>) {
    if (disposed || (patch && pending())) return;
    const token = ++ticket;
    const target = owner();
    const current = () => !disposed && token === ticket && target === owner();
    pending.set(true);
    error.set("");
    try {
      if (!store.engineReady()) throw Error(t("设备未连接", "Device offline"));
      const next = await api.call<VoiceStatus>(
        patch ? "voice-config" : "voice-status",
        patch ?? {},
      );
      if (!current()) return;
      if (
        !next?.prefs ||
        !next.realtime ||
        !next.tts ||
        !["cascade", "openai", "gemini"].includes(next.prefs.liveEngine)
      ) {
        throw Error(t("当前设备未提供实时语音", "Live voice is unavailable on this device"));
      }
      status.set(next);
      return next;
    } catch (e) {
      if (current()) error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) pending.set(false);
    }
  }
  effect(() => {
    const target = owner();
    queueMicrotask(() => {
      if (!disposed && target === owner()) {
        status.set(undefined);
        void request();
      }
    });
  });
  return { status, pending, error, request, owner };
}
