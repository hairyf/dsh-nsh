import { MarkdownView, markdownForDisplay } from "../../components/markdown-link";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  keymap,
  Scroll,
  signal,
  Text,
  View,
  type ScrollRef,
} from "nsh";
import { listRow } from "../../components/gallery-ui/look/surface";
import { Button, Checkbox, Collapsible } from "nsh/base";
import { TuiInput, type TuiInputRef } from "./tui-input";
import type { DshStore } from "../../shared/app-store";
import type { UserQuestionRequest } from "../../shared/domain-types";
import { SHORTCUT_SPECS, shortcutKeys } from "../../shared/keymap-config";
import { CELL_HEIGHT } from "../config";
import { imageInspectorOpen } from "../prompt/image-inspector";
import { cellWidth, truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import {
  answerFor,
  beginBatch,
  canNavigate,
  changeText,
  commitAnswer,
  moveFocus,
  optionWindow,
  ownsInput,
  pasteAnswer,
  pasteLimit,
  questionAt,
  requestKey,
  respond,
  toggleOption,
  type Answer,
  type Batch,
  type Draft,
} from "./question-model";

interface CardProps {
  store: DshStore;
  rows: () => number;
  columns: () => number;
  folded: () => boolean;
  onToggleFold?: () => void;
}
const plain = "font-mono text-xs text-foreground";
const bold = `${plain} font-bold`;
const muted = "font-mono text-xs text-muted-foreground";
const one = { numberOfLines: 1, lineHeight: CELL_HEIGHT };
const keys = (store: DshStore, id: string) =>
  shortcutKeys(
    SHORTCUT_SPECS.find((s) => s.id === id)!,
    store.settings().shortcuts,
  ).map((key) => (key === "ctrl+q" ? "alt+q" : key));

// Retain ordinary drafts on scene changes, never park a password outside
// the mounted batch. A fold, approval or overlay keeps the batch mounted.
const parked = new WeakMap<DshStore, Map<string, Batch>>();

export function QuestionCard(props: CardProps) {
  return (
    <Each of={props.store.transcript().questions.slice(0, 1)} key={requestKey}>
      {(request) => <QuestionBatch {...props} request={request} />}
    </Each>
  );
}

function QuestionBatch(props: CardProps & { request: () => UserQuestionRequest }) {
  const { store, request } = props;
  const id = requestKey(request());
  const cache = parked.get(store) ?? new Map<string, Batch>();
  parked.set(store, cache);
  const secret = request().questions.some((q) => q.secret);
  const batch = (!secret && cache.get(id)) || beginBatch(request());
  if (!secret) {
    cache.set(id, batch);
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
    cleanup(() => {
      const current = store.transcript();
      if (
        current.sessionId === request().sessionId &&
        !current.questions.some((row) => requestKey(row) === id)
      )
        cache.delete(id);
    });
  }
  const index = signal(batch.index);
  const sent = signal(false);
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const visible = () =>
    !store.overlay() && !imageInspectorOpen(store) && !store.transcript().approvals.length;
  const active = () => {
    const transcript = store.transcript();
    return (
      store.activeSessionId() === transcript.sessionId &&
      ownsInput(
        id,
        transcript.sessionId,
        transcript.questions[0],
        !visible() || sent() || props.folded(),
      )
    );
  };
  const total = () => request().questions.length;
  const progress = () => {
    const left = batch.answers.filter((a) => !a).length;
    return (
      `${t("Question", "提问")} · ${index() + 1}/${total()}` +
      (left > 1 ? t(` · ${left} left`, ` · 还剩 ${left} 题`) : "")
    );
  };
  const failed = signal(false);
  let busy = false;
  async function reply(answers: Answer[] | null) {
    if (!active() || busy) return;
    busy = true;
    try {
      const confirmed = await respond(request(), answers, store.sessionCommand);
      if (!confirmed) {
        if (!active()) return;
        failed.set(true);
        if (secret)
          store.showNotice(
            t("Question", "提问"),
            t("Reply not confirmed", "未收到回复回执"),
            "error",
          );
        return;
      }
      cache.delete(id);
      sent.set(true);
    } finally {
      busy = false;
    }
  }
  function go(to: number) {
    if (!active() || to < 0 || to >= total()) return;
    failed.set(false);
    batch.index = to;
    index.set(to);
  }
  function submit(answer: Answer) {
    if (!active()) return;
    const answers = commitAnswer(batch, answer);
    if (!answers) return go(batch.index);
    reply(answers);
  }
  effect(() => {
    if (!visible() || props.folded() || sent()) return;
    const cancel = () => reply(null);
    return keymap.bind(
      { escape: () => (index() > 0 ? go(index() - 1) : cancel()), "ctrl+c": cancel },
      { when: "always", overFocused: true },
    );
  });
  return (
    <If when={visible()}>
      <View testID="question-card" class="px-2" style={{ flexShrink: 0 }}>
        <If when={sent()}>
          <Text class={muted}>{t("Reply confirmed", "已收到回执")}</Text>
        </If>
        <If when={!sent() && total() === 0}>
          <Text class={muted}>{t("Empty question · Esc to decline", "空问卷 · Esc 取消")}</Text>
        </If>
        <If when={!sent() && total() > 0}>
          <Collapsible
            open={!props.folded()}
            content={
              <If when={!props.folded()}>
                <Each of={[index()]}>
                  {(position) => (
                    <QuestionPage
                      {...props}
                      batch={batch}
                      index={position()}
                      failed={failed}
                      active={() => active() && position() === index()}
                      submit={submit}
                      go={go}
                    />
                  )}
                </Each>
              </If>
            }
          >
            <Button
              focusable={false}
              expanded={!props.folded()}
              onPress={props.onToggleFold}
              testID="tui-question-fold"
            >
              <Text class={bold} style={one}>
                {(props.folded() ? "▸ " : "▾ ") +
                  progress() +
                  " · " +
                  (props.folded()
                    ? request().questions[index()].question.split("\n")[0]
                    : request().questions[index()].header || t("Answer", "回答"))}
              </Text>
            </Button>
          </Collapsible>
          <If when={props.folded()}>
            <Waiting
              hint={() =>
                `${t("Answer pending", "等待回答")} — ${keys(store, "questionFold")[0]} ${t("expand", "展开")}`
              }
            />
          </If>
        </If>
      </View>
    </If>
  );
}

function Waiting(props: { hint: () => string }) {
  const blink = signal(true);
  const timer = setInterval(() => blink.update((v) => !v), 500);
  cleanup(() => clearInterval(timer));
  return (
    <Text class={muted} style={one}>
      {(blink() ? "⏸ " : "  ") + props.hint()}
    </Text>
  );
}

function QuestionPage(
  props: CardProps & {
    request: () => UserQuestionRequest;
    batch: Batch;
    index: number;
    failed: () => boolean;
    active: () => boolean;
    submit: (answer: Answer) => void;
    go: (to: number) => void;
  },
) {
  const { store, index, batch } = props;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const q = questionAt(props.request(), index);
  const plan =
    q.plan || props.request().questions.length === 1 ? props.request().planMarkdown : null;
  const detail = q.detail === plan ? null : q.detail;
  const link = q.link && /^(?:https?:\/\/|file:|mailto:)[^\s\p{Cc}]+$/iu.test(q.link) ? q.link : "";
  const draft = signal(batch.drafts[index]);
  const error = signal("");
  const composing = signal(false);
  const inputRow = () => draft().focus === q.options.length;
  let editor: TuiInputRef | undefined;
  const initialRange = { start: draft().start, end: draft().end };
  let restored = false;
  let body: ScrollRef | undefined;
  let offset = 0;
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const active = () => !disposed && props.active();
  function edit(next: Draft, reposition = false) {
    if (!active()) return;
    batch.drafts[index] = next;
    draft.set(next);
    error.set("");
    if (reposition) editor?.setSelection(next.start, next.end);
  }
  function focus(at: number) {
    edit(moveFocus(q, draft(), at - draft().focus), true);
    editor?.focus();
  }
  function submit() {
    if (!active() || composing()) return;
    const answer = answerFor(q, draft());
    if (answer === "empty")
      error.set(t("Choose an option or type an answer", "请先选择选项或输入回答"));
    else if (answer === "feedback")
      error.set(t("Clear feedback before approving", "批准前请先清空修改建议"));
    else props.submit(answer);
  }
  function pick(at: number) {
    if (!active()) return;
    focus(at);
    if (q.multiSelect) edit(toggleOption(draft(), at));
    else submit();
  }
  function paste(text: string) {
    if (!active() || composing()) return;
    const result = pasteAnswer(q, draft(), text);
    if (result === "too-long")
      error.set(t(`Paste exceeds ${pasteLimit} characters`, `粘贴超过 ${pasteLimit} 字符`));
    else if (result !== draft()) edit(result, true);
  }
  let reading = false;
  async function clipboard() {
    if (reading || !active()) return;
    reading = true;
    try {
      const text = await Clipboard.readText();
      if (active() && !text) error.set(t("Clipboard is empty", "剪贴板为空"));
      else paste(text);
    } catch {
      if (active()) error.set(t("Could not read clipboard", "无法读取剪贴板"));
    } finally {
      reading = false;
    }
  }

  const message = () =>
    error() || (props.failed() ? t("Reply not confirmed · retry", "未收到回执 · 请重试") : "");
  const available = () => Math.max(6, Math.floor(props.rows() * 0.65));
  const budget = () => available() - 2 - Number(q.custom) - Number(!!message());
  const bodyRows = () =>
    Math.max(1, budget() - Math.min(Math.ceil(budget() / 2), q.options.length * 2));
  const measured = signal(1);
  const bodyHeight = signal(0);
  const scrolling = () => bodyHeight() > measured() * CELL_HEIGHT;
  function page(sign: number) {
    body?.scrollTo({
      y: Math.max(0, offset + sign * Math.max(1, measured() - 1) * CELL_HEIGHT),
      animated: false,
    });
  }
  const heights = q.options.map((o) => (o.description ? 2 : 1));
  const focusIndex = computed(() => draft().focus);
  const window = computed(() =>
    optionWindow(heights, focusIndex(), Math.max(1, budget() - measured())),
  );
  // Short lists may wrap at the column width. Once the list would overflow,
  // charge exactly one label row and at most one description row per option.
  const wrappedRows = computed(() => {
    const width = Math.max(1, props.columns() - (q.plan || q.multiSelect ? 9 : 7));
    const lines = (text: string) =>
      text
        .split("\n")
        .reduce((sum, line) => sum + Math.max(1, Math.ceil(cellWidth(line) / width)), 0);
    return q.options.reduce(
      (sum, o) => sum + lines(o.label) + (o.description ? lines(o.description) : 0),
      0,
    );
  });
  const compact = () => wrappedRows() > budget() - measured();
  const label = (value: string) => (compact() ? value.replace(/\s+/g, " ").trim() : value);
  const options = computed(() =>
    q.options
      .slice(window().start, window().end)
      .map((option, i) => ({ ...option, index: i + window().start })),
  );
  function pointer(at: number) {
    if (draft().focus === at) return "❯";
    if (at === window().start && at > 0) return "↑";
    if (at === window().end - 1 && window().end < q.options.length) return "↓";
    return " ";
  }
  const chosen = (at: number) =>
    q.multiSelect ? draft().checked.includes(at) : draft().focus === at;
  const shortcut = (name: string) => keys(store, name)[0];
  const hint = () =>
    [
      q.options.length ? "↑↓" : "",
      q.multiSelect ? `Space (${draft().checked.length})` : "",
      index ? t("Esc back", "Esc 上题") : t("Esc cancel", "Esc 取消"),
      props.request().questions.length > 1 && !q.plan ? t("←→ switch", "←→ 切题") : "",
      q.custom
        ? inputRow()
          ? `${shortcut("paste")} ${t("paste", "粘贴")}`
          : t("Tab custom", "Tab 自填")
        : "",
      `${shortcut("questionFold")} ${t("fold", "折叠")}`,
      index ? t("Ctrl+C cancel", "Ctrl+C 取消") : "",
    ]
      .filter(Boolean)
      .join(" · ");

  const previous = computed(() => canNavigate(q, draft(), -1));
  const next = computed(() => canNavigate(q, draft(), 1));
  const typing = computed(inputRow);
  const quickPick = computed(() => q.plan && !inputRow() && !draft().text);
  effect(() => {
    if (composing()) return;
    const actions: Record<string, () => void> = { enter: submit, "ctrl+enter": submit };
    const motions: Record<string, () => void> = {
      up: () => focus(draft().focus - 1),
      down: () => focus(draft().focus + 1),
    };
    if (previous()) motions.left = () => props.go(index - 1);
    if (next()) motions.right = () => props.go(index + 1);
    if (q.custom) {
      actions.tab = () => focus(q.options.length);
      for (const key of keys(store, "paste")) if (key !== "ctrl+v") actions[key] = clipboard;
    }
    if (!typing() && q.multiSelect)
      actions.space = () => edit(toggleOption(draft(), draft().focus));
    if (quickPick()) {
      for (let i = 0; i < Math.min(9, q.options.length); i++)
        actions[String(i + 1)] = () => pick(i);
    }
    for (const key of keys(store, "questionDetailUp")) motions[key] = () => page(-1);
    for (const key of keys(store, "questionDetailDown")) motions[key] = () => page(1);
    const unbind = keymap.bind(actions, { when: "always", overFocused: true });
    const unbindMoves = keymap.bind(motions, { when: "always", overFocused: true, repeat: true });
    return () => {
      unbind();
      unbindMoves();
    };
  });
  return (
    <View>
      <Scroll
        ref={(node) => {
          body = node;
        }}
        testID="tui-question-body"
        style={{ maxHeight: bodyRows() * CELL_HEIGHT }}
        onLayout={({ bounds }) =>
          measured.set(Math.max(1, Math.ceil(bounds.size.height / CELL_HEIGHT)))
        }
        onScroll={(e) => {
          offset = e.offset.y;
        }}
      >
        <View onLayout={({ bounds }) => bodyHeight.set(bounds.size.height)}>
          <Text class={bold}>{q.question}</Text>
          <If when={q.purpose}>
            <Text class={muted}>{q.purpose}</Text>
          </If>
          <If when={plan}>
            <MarkdownView
              selectable
              markdown={markdownForDisplay(plan ?? "", false, t("Incomplete link", "链接不完整"))}
            />
          </If>
          <If when={detail}>
            <MarkdownView
              selectable
              markdown={markdownForDisplay(detail ?? "", false, t("Incomplete link", "链接不完整"))}
            />
          </If>
          <If when={link}>
            <View selectable>
              <Text class={plain}>{link}</Text>
            </View>
          </If>
        </View>
      </Scroll>
      <Each of={options()} key={(o) => o.index}>
        {(o) => {
          const content = () => (
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                class={chosen(o().index) || draft().focus === o().index ? bold : plain}
                style={compact() ? one : { lineHeight: CELL_HEIGHT }}
              >
                {pointer(o().index) + (q.plan ? `${o().index + 1}. ` : " ") + label(o().label)}
              </Text>
              <If when={o().description && budget() - measured() > 1}>
                <Text class={muted} style={compact() ? one : { lineHeight: CELL_HEIGHT }}>
                  {(q.plan ? "    " : "  ") + label(o().description ?? "")}
                </Text>
              </If>
            </View>
          );
          if (q.multiSelect)
            return (
              <Checkbox
                focusable={false}
                {...listRow()}
                checked={chosen(o().index)}
                onChange={() => pick(o().index)}
                testID={`tui-question-option-${o().index}`}
              >
                {content()}
              </Checkbox>
            );
          // Single choices submit even when already focused; a checked Radio ignores that press.
          return (
            <Button
              focusable={false}
              {...listRow()}
              selected={chosen(o().index)}
              onPress={() => pick(o().index)}
              testID={`tui-question-option-${o().index}`}
            >
              {content()}
            </Button>
          );
        }}
      </Each>
      <If when={q.custom}>
        <View class="flex-row items-center" onPress={() => focus(q.options.length)}>
          <Text class={inputRow() ? bold : muted} style={one}>
            {(inputRow() ? "❯✎ " : " ✎ ") +
              (draft().attached
                ? truncateCells(draft().attached!, Math.floor(props.columns() / 4)) + ": "
                : "")}
          </Text>
          <TuiInput
            ref={(node) => {
              editor = node;
            }}
            testID={`answer-${q.id}`}
            autoFocus
            autoComplete="off"
            autoCorrect={false}
            autoCapitalize="none"
            class={plain}
            style={{ height: CELL_HEIGHT, padding: 0, flex: 1 }}
            masked={q.secret === true}
            value={draft().text}
            caret={inputRow()}
            submitBehavior="submit"
            onSubmit={submit}
            placeholder={q.plan ? t("Feedback", "修改建议") : t("Type an answer", "输入回答")}
            onFocus={() => {
              if (!restored && draft().text)
                editor?.setSelection(initialRange.start, initialRange.end);
              restored = true;
            }}
            onCompositionChange={({ composing: value }) => composing.set(value)}
            onChange={({ value }) => edit(changeText(q, draft(), value, value.length))}
            onSelectionChange={({ start, end }) => {
              if (end <= draft().text.length && (draft().start !== start || draft().end !== end))
                edit({ ...draft(), start, end });
            }}
            pasteBehavior="report"
            pasteMaxSize={0}
            onPaste={({ text }) => {
              if (text) paste(text);
              else error.set(t("Paste text only", "仅支持粘贴文本"));
            }}
          />
        </View>
      </If>
      <If when={message()}>
        <Text class={bold} style={one}>{`! ${message()}`}</Text>
      </If>
      <View class="flex-row">
        <Button focusable={false} testID="tui-question-submit" onPress={submit}>
          <Text class={bold} style={one}>
            {t("Enter submit", "Enter 提交")}
          </Text>
        </Button>
        <Text class={muted} style={{ ...one, flex: 1 }}>
          {" · " +
            (scrolling()
              ? `${shortcut("questionDetailUp")}/${shortcut("questionDetailDown")} · `
              : "") +
            hint()}
        </Text>
      </View>
    </View>
  );
}
