import { computed, effect, keymap, Scroll, signal, Text, View, type ScrollRef } from "nsh";
import { Button } from "nsh/base";
import { withoutAppNotes } from "../../../../client/shared/prompt-text";
import { CELL_HEIGHT } from "../../../../client/tui/config";
import { windowOf } from "../../../../client/tui/pages/session-model";
import { choiceWheel } from "../../../../client/tui/ui/choice-wheel";
import { Line } from "../../../../client/tui/side-panel/surface";
import type { TerminalOverlayProps } from "../../../../client/inject/terminal-actions";
import { capability, eligible, rewindController } from "../shared/controller";
import type { Target } from "../shared/engine";

const keys = { when: "always", overFocused: true, forFocus: true } as const;

function Option(props: {
  id: string; label: string; detail: string; focused: boolean; press: () => void; disabled?: boolean;
}) {
  return (
    <Button
      testID={"tui-rewind-" + props.id}
      focusable={false}
      selected={props.focused}
      disabled={props.disabled}
      onPress={props.press}
    >
      <Text style={{ numberOfLines: 1 }}>{(props.focused ? "❯ " : "  ") + props.label}</Text>
      <If when={!!props.detail}>
        <Line dim text={"  " + props.detail} />
      </If>
    </Button>
  );
}

export function RewindPicker(props: TerminalOverlayProps) {
  const { store, onClose } = props;
  const session = store.activeSessionId();
  const device = store.deviceScope();
  effect(() => {
    if (session !== store.activeSessionId() || device !== store.deviceScope()) onClose();
  });
  const engine = capability(store);
  const candidates = computed(() => {
    const { items, queue } = store.transcript();
    return [...items, ...queue].filter(eligible).reverse();
  });
  // Keep the target pinned while new messages enter or leave the queue.
  const selected = signal<Target | undefined>(undefined);
  const item = computed(() => {
    const pick = selected();
    if (!pick) return;
    return candidates().find(row => row.id === pick.id && ("seq" in row) === ("seq" in pick));
  });
  const { t, pending, identity, open, impact, plan, error, blocked, files, canRestore, hint, close, load, run } =
    rewindController(store, item, engine);
  const cursor = signal(0);
  const current = () => Math.min(cursor(), candidates().length - 1);
  const scrollMenu = choiceWheel(current, () => candidates().length, cursor.set);
  const both = signal(false);
  let scroll: ScrollRef | undefined;
  let offset = 0;
  const limit = () => Math.max(1, Math.min(15, props.rows() - 9));
  const preview = (target?: Target) => withoutAppNotes(target?.text ?? "").replace(/\s+/g, " ").trim() || t("仅附件", "Attachments only");
  const unsupported = () => {
    if (!store.activeSessionId()) return t("请先开始会话", "Start a conversation first");
    if (store.transcript().backend !== "dsh") return t("当前内核不支持撤回", "This backend cannot rewind messages");
    return "";
  };
  const unavailable = () => {
    if (!store.engineReady() || engine.ready() === false) return t("当前主机暂时无法撤回", "Rewind is unavailable on this host");
    if (store.syncError()) return t("会话同步失败", "Session sync failed");
    return "";
  };
  const waiting = () => !unsupported() && !unavailable() && (!engine.ready() || store.syncing() || (open() && !pending() && !plan() && !error()));
  function back() {
    if (engine.busy()) return;
    if (impact()) impact.set(false);
    else if (open()) close();
    else onClose();
  }
  function move(by: number) {
    if (unsupported() || unavailable() || waiting() || blocked()) return;
    if (impact()) {
      scroll?.scrollTo({ y: Math.max(0, offset + by * CELL_HEIGHT), animated: false });
    } else if (open()) {
      if (canRestore()) both.update(value => !value);
    } else {
      const n = candidates().length;
      if (n) cursor.set((current() + by % n + n) % n);
    }
  }
  async function enter(restore = both()) {
    if (unsupported() || waiting() || blocked()) return;
    if (unavailable()) {
      if (!store.engineReady()) store.ensureRuntime(store.settings().safeMode);
      else if (store.syncError()) store.refreshActiveTranscript();
      engine.retry();
      return;
    }
    if (!open()) {
      const target = candidates()[current()];
      if (!target) return;
      selected.set(target);
      both.set(false);
      if (identity()) await load();
    } else if (error()) await load();
    else if (restore && !impact()) {
      if (!canRestore()) return;
      both.set(true);
      offset = 0;
      impact.set(true);
    } else {
      await run(restore);
      if (store.overlay() === "rewind") onClose();
    }
  }
  keymap.bind(
    {
      escape: back,
      "ctrl+c": back,
      enter: () => void enter(),
      up: () => move(-1),
      down: () => move(1),
      pageup: () => move(-limit()),
      pagedown: () => move(limit()),
    },
    keys,
  );
  const title = () => {
    if (impact()) return t("撤回对话和文件", "Rewind conversation and files");
    if (!open()) return t("撤回", "Rewind");
    return pending()
      ? t("撤回这条插话？", "Withdraw this queued message?")
      : t("撤回到这条消息？", "Rewind conversation to this message?");
  };
  const confirm = () => impact() || (open() && pending());
  return (
    <View
      testID="tui-rewind"
      class="absolute inset-x-0 bottom-0 border border-foreground bg-background px-2"
      onWheel={
        open() || unsupported() || unavailable() || waiting() || blocked() ? undefined : scrollMenu
      }
      style={{ maxHeight: Math.max(5, props.rows() - 1) * CELL_HEIGHT }}
    >
      <Line bold text={title()} />
      <If when={!!engine.busy()}>
        <Line dim text={t("正在撤回…", "Rewinding…")} />
      </If>
      <If when={!!unsupported()}>
        <Line dim text={unsupported()} />
      </If>
      <If when={!unsupported() && !!unavailable()}>
        <Option
          id="unavailable"
          label={t("重试", "Retry")}
          detail={unavailable()}
          focused
          press={() => void enter()}
        />
      </If>
      <If when={!engine.busy() && !unsupported() && !unavailable() && !open()}>
        <Line dim text={t("选择要撤回的消息", "Pick a message to rewind the conversation to")} />
        <If when={!candidates().length}>
          <Line dim text={t("没有可撤回的消息", "No messages to rewind to")} />
        </If>
        <Each of={windowOf(candidates(), current(), limit())} key="index">
          {(row) => {
            const i = () => candidates().indexOf(row());
            return (
              <Option
                id={String(i())}
                label={("seq" in row() ? "" : t("[插话] ", "[Queued] ")) + preview(row())}
                detail={i() === 0 ? t("最近一条消息", "Last message") : ""}
                focused={current() === i()}
                press={() => cursor.set(i())}
              />
            );
          }}
        </Each>
      </If>
      <If when={open()}>
        <Line dim text={preview(item())} />
        <If when={!!error()}>
          <Option
            id="retry"
            label={t("重试", "Retry")}
            detail={error()}
            focused
            press={() => void enter()}
          />
        </If>
        <If when={pending()}>
          <Line
            dim
            wrap
            text={t(
              "撤回这条及之后的插话，当前回复会继续生成。",
              "Withdraw this and later queued messages while the reply continues.",
            )}
          />
        </If>
        <If when={plan() && !impact()}>
          <Option
            id="conversation"
            label={t("仅撤回对话", "Rewind conversation only")}
            focused={!both()}
            press={() => void enter(false)}
            detail={
              store.transcript().running
                ? t("停止当前回复并撤回后续对话", "Stop this reply and rewind the conversation")
                : t("对话从此处重新开始", "Conversation restarts here")
            }
          />
          <Option
            id="both"
            label={t("撤回对话和文件", "Rewind conversation and files")}
            detail={hint()}
            focused={both()}
            press={() => void enter(true)}
            disabled={!canRestore()}
          />
        </If>
        <If when={impact()}>
          <Scroll
            ref={(node) => {
              scroll = node;
            }}
            style={{ maxHeight: limit() * CELL_HEIGHT }}
            onScroll={(event) => {
              offset = event.offset.y;
            }}
          >
            <Each of={files()?.changes ?? []} key="index">
              {(change) => (
                <Text
                  class={
                    change().action === "delete"
                      ? "font-mono text-xs text-destructive"
                      : "font-mono text-xs text-foreground"
                  }
                >
                  {(change().action === "delete" ? t("删除", "Delete") : t("恢复", "Restore")) +
                    " " +
                    change().path}
                </Text>
              )}
            </Each>
            <Each of={files()?.skipped ?? []} key="index">
              {(file) => <Line dim wrap text={t("跳过", "Skip") + " " + file().path} />}
            </Each>
          </Scroll>
        </If>
      </If>
      <If when={waiting()}>
        <Line dim text={t("正在检查快照…", "Checking snapshots…")} />
      </If>
      <If when={!engine.busy()}>
        <View class="flex-row gap-2 flex-wrap">
          <If when={!unsupported() && (unavailable() || candidates().length)}>
            <Button
              testID="tui-rewind-enter"
              focusable={false}
              disabled={waiting() || blocked()}
              onPress={() => void enter()}
            >
              <Line
                bold
                text={
                  confirm()
                    ? t("Enter 确认撤回", "Enter to confirm")
                    : t("Enter 选择", "Enter to select")
                }
              />
            </Button>
          </If>
          <Button testID="tui-rewind-back" focusable={false} onPress={back}>
            <Line
              dim
              text={open() ? t("Esc 返回", "Esc to go back") : t("Esc 退出", "Esc to exit")}
            />
          </Button>
        </View>
      </If>
    </View>
  );
}
