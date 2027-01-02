import { cleanup, computed, effect, lifecycle, linkedSignal, signal } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import { attachments, commit, refill, type Preview, type Target } from "./engine";

// One capability probe per foreground connection, shared by every visible row.
export function capability(store: DshStore) {
  const owner = computed(() => {
    if (!store.engineReady() || lifecycle() === "background") return "";
    const runtime = store.runtime();
    return JSON.stringify([store.deviceScope(), runtime.dshPid, runtime.dshUrl]);
  });
  const attempt = signal(0);
  // Keep the result tied to its connection. A foreground transition can
  // invalidate the source without changing the connection or rerunning the probe.
  const result = signal<{ key: string; request: number; available: boolean } | null>(null);
  const ready = computed(() => {
    const probe = result();
    return probe?.key === owner() && probe.request === attempt() ? probe.available : null;
  });
  const busy = linkedSignal(() => {
    owner();
    return "";
  });
  effect(() => {
    const request = attempt();
    const key = owner();
    if (!key) return;
    let active = true;
    let timer: number;
    async function check() {
      const available = await store.requestAsync<boolean>("sessions/rewindAvailable").catch(() => false);
      if (!active || key !== owner()) return;
      result.set({ key, request, available });
      timer = setTimeout(check, 30000);
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  });
  return { key: () => ready() ? owner() : "", ready, busy, retry: () => attempt.update(value => value + 1) };
}

export function eligible(message: Target) {
  if ("seq" in message) return message.role === "user" && !message.streaming;
  return message.sourceKind === "user" && message.slot === "next-step" && !!message.inboxId && !message.failed;
}

export function rewindController(store: DshStore, item: () => Target | undefined, engine?: ReturnType<typeof capability>) {
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const label = () => t("撤回", "Rewind");
  const pending = () => {
    const target = item();
    return !!target && !("seq" in target);
  };
  const identity = computed(() => {
    if (!engine?.key()) return "";
    const message = item();
    if (!message || !eligible(message)) return "";
    const { sessionId, backend } = store.transcript();
    if (backend !== "dsh" || !sessionId || sessionId !== store.activeSessionId() || store.syncing() || store.syncError()) return "";
    return JSON.stringify([engine.key(), sessionId, store.draftGeneration(), message.id]);
  });
  const open = linkedSignal(() => { identity(); return false; });
  const impact = linkedSignal(() => { identity(); return false; });
  const plan = linkedSignal<Preview | null>(() => { identity(); return null; });
  const error = linkedSignal(() => { identity(); return ""; });
  const busy = () => !!engine?.busy();
  const blocked = () => busy() || store.sending();
  const files = () => {
    const value = plan()?.files;
    return value?.available ? value : undefined;
  };
  const canRestore = () => !!files()?.changes.length;
  const hint = () => {
    const value = plan()?.files;
    if (!value) return t("正在检查快照…", "Checking snapshots…");
    if (!value.available) return value.reason === "store-unsupported"
      ? t("快照版本不兼容", "Incompatible snapshot version") : t("这条消息没有快照", "No snapshot for this message");
    return canRestore() ? t("撤回对话并恢复工作区文件", "Restore workspace files too") : t("没有可恢复的文件变更", "No file changes to restore");
  };
  let revision = 0;
  function close() {
    revision++;
    open.set(false);
    impact.set(false);
    plan.set(null);
  }
  cleanup(() => { revision++; });

  async function load() {
    const id = identity();
    const target = item();
    if (!id || !target) return;
    const token = ++revision;
    const current = () => revision === token && open() && id === identity();
    error.set("");
    plan.set(null);
    open.set(true);
    if (!("seq" in target)) return;
    try {
      const value = await store.requestAsync<Preview>("sessions/rewindPreview", {
        sessionId: store.transcript().sessionId, seq: target.seq,
      });
      if (current()) plan.set(value);
    } catch (reason) {
      if (current()) error.set(String(reason).includes("target-missing")
        ? t("这条消息已离开当前上下文。", "This message is no longer in context.")
        : t("无法预览撤回，请重试。", "Could not preview rewind. Try again."));
    }
  }

  async function run(both = false) {
    const id = identity();
    const target = item();
    const snapshot = plan();
    if (!engine || !target || !id || blocked() || (!pending() && !snapshot) || (both && !canRestore())) return;
    const key = engine.key();
    const generation = store.draftGeneration();
    const { sessionId } = store.transcript();
    const current = () => engine.key() === key && generation === store.draftGeneration() && sessionId === store.activeSessionId();
    engine.busy.set(id);
    close();
    try {
      const files = await attachments(store, sessionId, target);
      if (!current() || identity() !== id || store.sending()) return;
      const { complete, files: result } = await commit(store, sessionId, target, snapshot, both);
      // The marker can unmount this row before the commit response arrives.
      if (!current()) return;
      const original = snapshot?.withdraw ?? target;
      const missing = refill(store, original.text, files, original.attachments.length);
      store.refreshActiveTranscript();
      const warnings = [];
      if (!complete) warnings.push(t("部分后续插话已被接收，请检查对话。", "Some later messages may already be in the conversation."));
      if (missing) warnings.push(t("请重新添加未能恢复的附件。", "Reattach any missing attachments."));
      if (both && !result?.applied) warnings.push(t("工作区文件未恢复。", "Workspace files could not be restored."));
      if (result?.applied) {
        const issues = [...result.skipped, ...result.failed];
        if (issues.length) warnings.push(t("未恢复的文件", "Files left unrestored") + " · " + issues.map(file => file.path).join(", "));
      }
      if (warnings.length) store.showNotice(label(), warnings.join("\n"), "warning");
    } catch (reason) {
      if (current()) {
        store.refreshActiveTranscript();
        store.showNotice(label(), /head-changed|files-changed|preview-expired/.test(String(reason))
          ? t("对话或文件已变化，请重新预览。", "The conversation or files changed. Preview again.")
          : t("未能确认撤回结果，请检查对话后重试。", "Could not confirm rewind. Check the conversation and retry."), "error");
      }
    } finally {
      if (engine.busy() === id) engine.busy.set("");
    }
  }
  return { t, label, pending, identity, open, impact, plan, error, blocked, files, canRestore, hint, close, load, run };
}
