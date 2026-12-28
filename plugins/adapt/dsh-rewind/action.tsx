import { cleanup, computed, effect, keymap, lifecycle, linkedSignal, Scroll, Text, View, windowSize, type ViewRef, type ViewStyle } from "nsh";
import { Button as BaseButton, Popover } from "nsh/base";
import {
  Button, buttonLabel, buttonLook, colors, dialogText, focusRing, Icon, insetSurface, menuHighlight, menuItemLabel, menuItemLook,
  menuItemNote, menuPressed, popoverLook, Tip, toastTitle,
} from "../../../client/components/gallery-ui";
import type { DshStore } from "../../../client/shared/app-store";
import { withoutAppNotes } from "../../../client/shared/prompt-text";
import type { ActionExtension } from "../actions";
import { attachments, commit, refill, type Preview, type Target } from "./engine";

// One capability probe per foreground connection, shared by every visible row.
function capability(store: DshStore) {
  const owner = computed(() => {
    if (!store.engineReady() || lifecycle() === "background") return "";
    const runtime = store.runtime();
    return JSON.stringify([store.deviceScope(), runtime.dshPid, runtime.dshUrl]);
  });
  const ready = linkedSignal(() => { owner(); return false; });
  const busy = linkedSignal(() => { owner(); return ""; });
  effect(() => {
    const key = owner();
    if (!key) return;
    let active = true;
    let timer: number;
    async function check() {
      const available = await store.requestAsync<boolean>("sessions/rewindAvailable").catch(() => false);
      if (!active || key !== owner()) return;
      ready.set(available);
      timer = setTimeout(check, 30000);
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  });
  return { key: () => ready() ? owner() : "", busy };
}

const engines = new WeakMap<DshStore, ReturnType<typeof capability>>();

function action(store: DshStore, item: () => Target, button: () => ViewStyle) {
  const engine = engines.get(store);
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const label = () => t("撤回", "Rewind");
  const pending = () => !("seq" in item());
  const identity = computed(() => {
    if (!engine?.key()) return "";
    const message = item();
    if ("seq" in message) {
      if (message.role !== "user" || message.streaming) return "";
    } else if (message.sourceKind !== "user" || message.slot !== "next-step" || !message.inboxId || message.failed) return "";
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
    if (!engine || !id || blocked() || (!pending() && !snapshot) || (both && !canRestore())) return;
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

  let chat: ViewRef | undefined;
  let both: ViewRef | undefined;
  let confirm: ViewRef | undefined;
  let onFiles = false;
  effect(() => {
    if (!open()) return;
    if (impact() || pending()) {
      queueMicrotask(() => confirm?.focus());
    } else if (plan()) {
      queueMicrotask(() => chat?.focus());
      const move = () => (onFiles || !canRestore() ? chat : both)?.focus();
      return keymap.bind({ up: move, down: move }, { when: "always", overFocused: true });
    }
  });
  const back = () => { impact.set(false); };
  return {
    active: open,
    render: () => (
      <If when={!!identity()}>
        <Popover placement="bottom" align="end" margin={8} offset={4} open={open()}
          onOpenChange={event => {
            if (event.open) { onFiles = false; void load(); }
            else if (event.reason === "cancel" && impact()) back();
            else close();
          }}
          trigger={<BaseButton testID="rewind-message" accessibilityLabel={label()} tooltip={<Tip label={label()} />}
            disabled={blocked()} style={button()} hoverStyle={menuHighlight()} activeStyle={menuPressed()} focusVisibleStyle={focusRing()}>
            <Icon name="undo" size={16} tint={colors.muted} />
          </BaseButton>}
          popupStyle={popoverLook({ width: Math.min(300, windowSize().width - 76) })}>
          <If when={!impact()}>
            <View style={{ gap: 4 }}>
              <Text style={toastTitle()}>{pending() ? t("撤回这条插话？", "Withdraw this queued message?") : t("撤回到这条消息", "Rewind to this message")}</Text>
              <Text style={{ ...dialogText(), numberOfLines: 2 }}>{withoutAppNotes(item().text).trim() || t("仅附件", "Attachments only")}</Text>
            </View>
            <If when={pending()}>
              <Text style={dialogText()}>{t("撤回这条及之后的插话，当前回复会继续生成。", "Withdraw this and later queued messages while the reply continues.")}</Text>
            </If>
            <If when={!!error()}>
              <Text style={dialogText()}>{error()}</Text>
              <Button label={t("重试", "Retry")} variant="ghost" size="small" onPress={() => void load()} />
            </If>
            <If when={!pending() && !error()}>
              <BaseButton ref={chat} onFocusIn={() => { onFiles = false; }} {...menuItemLook({ tall: true })} disabled={!plan() || blocked()} onPress={() => void run()}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={menuItemLabel()}>{t("仅撤回对话", "Rewind conversation only")}</Text>
                  <Text style={menuItemNote()}>{store.transcript().running ? t("停止当前回复并撤回后续对话", "Stop this reply and rewind the conversation") : t("撤回这条消息及之后的对话", "Remove this message and all replies after it")}</Text>
                </View>
              </BaseButton>
              <BaseButton ref={both} onFocusIn={() => { onFiles = true; }} {...menuItemLook({ tall: true })} disabled={!canRestore() || blocked()} onPress={() => impact.set(true)}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={menuItemLabel()}>{t("撤回对话和文件", "Rewind conversation and files")}</Text>
                  <Text style={menuItemNote()}>{hint()}</Text>
                </View>
              </BaseButton>
            </If>
          </If>
          <If when={impact()}>
            <Scroll style={{ ...insetSurface(), maxHeight: Math.min(260, windowSize().height * 0.35), flexShrink: 1 }} contentStyle={{ padding: 10, gap: 6 }}>
              <Each of={files()?.changes ?? []} key="index">{change => (
                <Text style={dialogText()}>{(change().action === "delete" ? t("删除", "Delete") : t("恢复", "Restore")) + " " + change().path}</Text>
              )}</Each>
              <Each of={files()?.skipped ?? []} key="index">{file => <Text style={dialogText()}>{t("跳过", "Skip") + " " + file().path}</Text>}</Each>
            </Scroll>
          </If>
          <If when={impact() || pending()}>
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <Button size="small" variant="ghost" label={pending() ? t("取消", "Cancel") : t("返回", "Back")} onPress={() => pending() ? close() : back()} />
              <BaseButton ref={confirm} disabled={blocked()} {...buttonLook("primary", { size: "small" })} onPress={() => void run(impact())}>
                <Text style={buttonLabel("primary", { size: "small" })}>{t("确认撤回", "Confirm rewind")}</Text>
              </BaseButton>
            </View>
          </If>
        </Popover>
      </If>
    ),
  };
}

export const rewindActions: ActionExtension = {
  watch(store) { engines.set(store, capability(store)); },
  message: action,
  pending(store, item) {
    return action(store, item, () => ({ alignItems: "center", justifyContent: "center", width: 32, height: 32 })).render();
  },
};
