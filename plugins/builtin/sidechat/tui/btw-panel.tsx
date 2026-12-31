import type { createSideChat } from "./side-chat";
type Props = { ctx: Surface; chat: ReturnType<typeof createSideChat> };
import { Clipboard, computed, effect, signal, View } from "nsh";
import { ApprovalCard } from "../../../../client/components/native/interaction-cards";
import { sidePluginMessage } from "../shared/setup";
import { QuestionCard } from "../../../../client/tui/ui/question-card";
import { bindSurface, Editor, Line, Press, Row, Section, type Surface } from "../../../../client/tui/side-panel/surface";

function Pending(props: Props) {
  const { store, width, rows } = props.ctx;
  const { running, refresh } = props.chat;
  const id = running()!.id;
  const transcript = signal(running()!.state);
  effect(() => {
    const topic = running();
    if (topic?.id === id) transcript.set(topic.state);
  });
  const child = { ...store, activeSessionId: signal<string | null>(id), transcript,
    refreshActiveTranscript: () => { void refresh(id); return transcript(); } };
  return <View>
    <If when={transcript().approvals[0]}>{request => <ApprovalCard store={child} request={request} />}</If>
    <QuestionCard store={child} rows={rows} columns={width} folded={() => false} />
  </View>;
}

export function BtwPanel(props: Props) {
  const { ctx } = props,
    { store, panel, t } = ctx;
  const {
    plugin,
    draft,
    turns,
    current,
    fresh,
    selected,
    setupNeeded,
    sending,
    running,
    error,
    active,
    refresh,
    submit,
    stop,
    previous,
    history,
    reopen,
  } = props.chat;
  const { phase, busy, install, check, restart } = plugin;
  const setupLabel = computed(() => {
    switch (phase()) {
      case "checking":
      case "installing":
        return "";
      case "missing":
        return t("Install side chat", "安装旁问插件");
      case "disabled":
        return t("Enable side chat", "启用旁问");
      case "failed":
        return t("Retry", "重试");
      case "restart":
        return busy() ? "" : t("Restart DSH", "重启内核");
      default:
        return t("Check again", "重新检查");
    }
  });
  function setup() {
    if (!setupNeeded() || !setupLabel()) return;
    if (phase() === "restart") restart();
    else if (["missing", "disabled", "failed"].includes(phase())) void install();
    else void check(true);
  }
  let edit: (() => void) | undefined;
  const historyIndex = signal(-1);
  const newTopic = () => {
    fresh.set(true);
    edit?.();
  };
  const select = (id: string) => {
    selected.set(id);
    fresh.set(false);
  };
  const quote = () => {
    const turn = current();
    return turn?.answer ? `BTW · ${turn.question}\n${turn.answer}` : "";
  };
  const attach = () => {
    if (quote()) store.quotedText.set(store.quotedText() === quote() ? null : quote());
  };
  const copy = () => {
    const text = current()?.answer || [...turns()].reverse().find((item) => item.answer)?.answer;
    if (!text) return;
    const fail = () =>
      store.showNotice("BTW", t("Could not copy answer.", "无法复制回答。"), "warning");
    void Clipboard.writeText(text).then((result) => {
      if (result === "failed") fail();
      else
        store.showNotice(
          "BTW",
          result === "written"
            ? t("Copied answer.", "回答已复制。")
            : t("Copy requested.", "已请求复制。"),
        );
    }, fail);
  };
  const retry = () => {
    const id = running()?.id ?? active()?.id;
    if (id) void refresh(id);
  };
  bindSurface(
    ctx,
    () =>
      setupNeeded()
        ? t("i setup · ↵ edit", "i 设置 · ↵ 编辑")
        : running()
          ? t("x stop · c copy", "x 停止 · c 复制")
          : t("↵ ask · n new · s attach · c copy", "↵ 提问 · n 新话题 · s 引用 · c 复制"),
    (key) => {
      const i = turns().findIndex((item) => item.id === current()?.id);
      if (key === "h" && previous().length && !sending() && !running()) {
        historyIndex.set((historyIndex() + 1) % previous().length);
      } else if (key === "enter" && previous()[historyIndex()]) {
        void reopen(previous()[historyIndex()]);
        historyIndex.set(-1);
      } else if (key === "n") newTopic();
      else if (key === "s") attach();
      else if (key === "c") copy();
      else if (key === "i") setup();
      else if (key === "r") retry();
      else if (key === "x") void stop();
      else if (key === "enter" || key === "tab" || (key === "down" && i >= turns().length - 1))
        edit?.();
      else if (turns().length && ["up", "down", "home", "end"].includes(key)) {
        const next =
          key === "home"
            ? 0
            : key === "end"
              ? turns().length - 1
              : Math.max(0, i + (key === "up" ? -1 : 1));
        select(turns()[next].id);
      } else return false;
      return true;
    },
  );
  return (
    <View>
      <If when={!!history.error()}>
        <Press
          ctx={ctx}
          text={t("Retry loading side conversations", "重新加载侧边对话")}
          run={() => void history.refresh()}
        />
      </If>
      <If when={!sending() && !running() && !!previous().length}>
        <Section
          ctx={ctx}
          title={t("Side conversations · h select · ↵ open", "侧边对话 · h 选择 · ↵ 打开")}
        />
        <Each of={previous()} key={(item) => item.id}>
          {(item, index) => (
            <Row
              ctx={ctx}
              selected={historyIndex() === index()}
              label={item().title}
              run={() => {
                historyIndex.set(-1);
                void reopen(item());
              }}
            />
          )}
        </Each>
      </If>
      <Each of={turns()} key={(item) => item.id}>
        {(item, i) => (
          <View>
            <If when={item().topic !== turns()[i() - 1]?.topic}>
              <Section ctx={ctx} title={item().question.split("\n")[0]} />
            </If>
            <Row
              ctx={ctx}
              selected={current()?.id === item().id}
              label={item().question}
              run={() => select(item().id)}
            />
            <If when={current()?.id === item().id && !!item().answer}>
              <Line wrap text={item().answer} />
              <View class="flex-row">
                <Press
                  ctx={ctx}
                  text={store.quotedText() === quote() ? t("Detach", "撤回") : t("Attach", "引用")}
                  run={attach}
                />
                <Press ctx={ctx} text={t("Copy", "复制")} run={copy} />
              </View>
            </If>
          </View>
        )}
      </Each>
      <If when={sending() || !!running()}>
        <Line dim wrap text={running()?.state.workingActivity || t("Working…", "处理中…")} />
        <If when={!!running()}>
          <Press ctx={ctx} text={t("Stop", "停止")} run={() => void stop()} />
        </If>
      </If>
      <If when={!!error() || !!active()?.state.turnError}>
        <Line wrap text={error() || active()?.state.turnError || ""} />
        <If when={!!active()}>
          <Press ctx={ctx} text={t("Refresh", "刷新")} run={retry} />
        </If>
      </If>
      <If when={setupNeeded()}>
        <Line wrap text={sidePluginMessage(plugin, (zh, en) => t(en, zh))} />
        <If when={!!setupLabel()}>
          <Press ctx={ctx} testID="tui-side-setup" text={setupLabel()} run={setup} />
        </If>
      </If>
      <If
        when={panel.pending()}
        else={
          <View>
            <Section
              ctx={ctx}
              title={fresh() || !active() ? t("New topic", "新话题") : t("Follow up", "继续追问")}
            />
            <Editor
              ctx={ctx}
              testID="tui-panel-btw-input"
              register={(focus) => {
                edit = focus;
              }}
              placeholder={t("Ask on the side…", "不写入主对话…")}
              value={draft()}
              onChange={(v) => draft.set(v)}
              submit={() => {
                if (setupNeeded()) panel.leaveInput();
                else void submit();
              }}
              label={t("Ask", "提问")}
            />
            <If when={!fresh() && !!active()}>
              <Press ctx={ctx} text={t("New topic", "新话题")} run={newTopic} />
            </If>
          </View>
        }
      >
        <Pending {...props} />
      </If>
    </View>
  );
}
