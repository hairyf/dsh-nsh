import { MarkdownView, markdownForDisplay } from "../markdown-link";
import { computed, keymap, signal, Text, View } from "nsh";
import { Checkbox, Input, Radio, RadioGroup } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import type { ApprovalRequest, QuestionOption, UserQuestionItem, UserQuestionRequest } from "../../shared/domain-types";
import { Button, CheckboxMark, checkboxLook, inputLook, RadioRing, terminal } from "../gallery-ui/index";
import { questionDisplay } from "./question-display";
import { DiffViewCard } from "./diff-view-card";

function translator(store: DshStore) {
  return (en: string, zh: string) => store.settings().lang === "zh-CN" ? zh : en;
}

type Pending = UserQuestionRequest | ApprovalRequest;
type CardProps<T extends Pending> = { store: DshStore; request: () => T };

function responder(store: DshStore, request: () => Pending) {
  const busy = signal(false);
  async function reply(payload: Record<string, unknown>) {
    const { sessionId, clientId, eventId } = request();
    if (busy() || store.transcript().sessionId !== sessionId || store.overlay()) return false;
    const action = "questions" in request() ? "questions/respond" : "approvals/respond";
    busy.set(true);
    try {
      const result = await store.sessionCommand<{ ok: boolean; eventId: string }>(action, {
        sessionId,
        clientId,
        eventId,
        ...payload,
      });
      return result?.ok && result.eventId === eventId;
    } finally {
      busy.set(false);
    }
  }
  return { busy, reply };
}

function Approval(props: CardProps<ApprovalRequest>) {
  const { store, request } = props;
  const t = translator(store);
  const { busy, reply } = responder(store, request);
  const tool = computed(() => {
    const id = request().callId;
    if (id) {
      for (const message of store.transcript().items) {
        const match = message.tools.find((item) => item.callId === id);
        if (match) return match;
      }
    }
    return null;
  });
  const files = computed(() => {
    const diff = tool()?.diff;
    if (diff?.length) return diff;
    const lines = request().diffPreview;
    if (!lines.length) return [];
    return [{ path: request().toolName, status: "", lines,
      additions: lines.filter((line) => line.kind === "add").length,
      deletions: lines.filter((line) => line.kind === "del").length }];
  });
  const allow = () => reply({ decision: "allowed-once" });
  const reject = () => reply({ decision: "rejected" });
  const yes = signal(false);
  if (terminal) {
    const flip = () => yes.set(!yes());
    keymap.bind({ up: flip, down: flip, left: flip, right: flip, "1": () => yes.set(false), "2": () => yes.set(true),
      enter: () => yes() ? allow() : reject(), escape: reject, "ctrl+c": reject }, { when: "notEditing" });
  }
  return (
    <View testID="approval-card" class={terminal ? "px-2" : "rounded-[16px] bg-card p-4 gap-3"}>
      <Text class="font-semibold text-foreground">{`${t("Permission required", "请求授权")} · ${request().toolName}`}</Text>
      <If when={request().reason}><Text class="text-foreground">{request().reason}</Text></If>
      <If when={tool()?.argsPreview && !files().length}>
        <View selectable><Text class="rounded-[8px] bg-muted px-2 py-1 font-mono text-sm text-foreground">{tool()?.argsPreview}</Text></View>
      </If>
      <If when={files().length}><DiffViewCard files={files} layout={() => store.settings().diffLayout} /></If>
      <View class="flex-row flex-wrap items-center gap-2">
        <Button label={(terminal ? "1. " : "") + t("Reject", "拒绝")} variant="secondary" selected={terminal && !yes()} disabled={busy()} onPress={reject} />
        <Button label={(terminal ? "2. " : "") + t("Allow once", "仅允许这一次")} variant={terminal ? "secondary" : "primary"} selected={terminal && yes()} disabled={busy()} onPress={allow} />
        <If when={terminal}><Text class="text-muted-foreground">{t("↑↓ select · Enter confirm · Esc reject", "↑↓ 选择 · Enter 确认 · Esc 拒绝")}</Text></If>
      </View>
    </View>
  );
}

export function ApprovalCard(props: CardProps<ApprovalRequest>) {
  return <Each of={[props.request()]} key={(q) => `${q.sessionId}:${q.eventId}`}>
    {(request) => <Approval store={props.store} request={request} />}
  </Each>;
}

function Label(props: { option: () => QuestionOption }) {
  return (
    <View class="flex-1">
      <Text class="font-medium text-foreground">{props.option().label}</Text>
      <If when={props.option().description}><Text class="text-sm text-muted-foreground">{props.option().description}</Text></If>
    </View>
  );
}

export function ChoiceRows(props: {
  label: string;
  compact?: boolean;
  options: QuestionOption[];
  selected: number[];
  multi: boolean;
  disabled: boolean;
  change: (next: number[]) => void;
}) {
  const row = terminal
    ? "flex-row items-center"
    : props.compact
      ? "group flex-row items-center rounded-lg gap-2 px-1 py-1 hover:bg-muted"
      : "group flex-row items-center rounded-[12px] gap-3 px-3 py-2 hover:bg-muted checked:bg-muted";
  const picked = (i: number) => props.selected.includes(i);
  return <If when={props.multi} else={
    <RadioGroup axis="vertical" accessibilityLabel={props.label}>
      <Each of={props.options} key="index">
        {(option, i) => (
          <Radio class={row} checked={picked(i())} disabled={props.disabled} onChange={() => props.change([i()])}>
            <If when={!terminal}><RadioRing on={picked(i())} /></If>
            <Label option={option} />
          </Radio>
        )}
      </Each>
    </RadioGroup>
  }>
    <Each of={props.options} key="index">
      {(option, i) => (
        <Checkbox class={row} {...checkboxLook()} checked={picked(i())} disabled={props.disabled}
          indicator={<CheckboxMark mark={picked(i()) ? "check" : null} />}
          onChange={({ checked }) => props.change(checked ? [...props.selected, i()] : props.selected.filter((n) => n !== i()))}>
          <Label option={option} />
        </Checkbox>
      )}
    </Each>
  </If>;
}

type Draft = { selected: number[]; text: string; open: boolean };
// Retain unsent answers when the terminal minimizes a question or a chat row is recycled.
const drafts = new WeakMap<DshStore, Map<string, Draft[]>>();

function Questions(props: CardProps<UserQuestionRequest>) {
  const { store, request } = props;
  const t = translator(store);
  const { busy, reply } = responder(store, request);
  const questions = () => request().questions;
  // Only the rendered rows use localized labels. Drafts and answers index the original options.
  const rows = computed(() => questions().map(q => questionDisplay(q, store.settings().lang === "zh-CN")));
  const cache = drafts.get(store) ?? new Map<string, Draft[]>();
  drafts.set(store, cache);
  const key = `${request().sessionId}:${request().eventId}`;
  const draft = signal<Draft[]>(cache.get(key) ?? questions().map((q) => {
    const selected = q.options.flatMap((option, i) => q.defaultSelected?.includes(option.label) ? [i] : []);
    return { selected: q.multiSelect ? selected : selected.slice(0, 1), text: "", open: !q.options.length };
  }));
  function edit(at: number, patch: Partial<Draft>) {
    const next = draft().slice();
    next[at] = { ...next[at], ...patch };
    cache.set(key, next.map((entry, i) => questions()[i].secret ? { ...entry, text: "" } : entry));
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
    draft.set(next);
  }
  const intent = (q: UserQuestionItem) => q.intent?.kind ?? (questions().length === 1 ? request().intent : "");
  const detail = (q: UserQuestionItem) => q.detail === request().planMarkdown ? null : q.detail;
  const plan = (q: UserQuestionItem) => intent(q) === "plan-review";
  const explicit = (q: UserQuestionItem) => q.hideCustomInput || intent(q) === "approval" ||
    (request().intent === "schedule-authorization" && q.id.startsWith("dsh-go-schedule-authorization-"));
  const answers = computed(() => questions().map((q, i) => {
    const entry = draft()[i];
    const custom = !explicit(q) && entry.open ? (q.secret ? entry.text : entry.text.trim()) : "";
    // Approving a plan must never carry custom feedback. The separate feedback
    // path explicitly selects the non-approve option when the asker has one.
    const selected = plan(q) && custom && q.intent?.approve
      ? q.options.filter((opt) => opt.label !== q.intent?.approve).slice(0, 1).map((opt) => opt.label)
      : q.options.filter((_, j) => entry.selected.includes(j)).map((opt) => opt.label);
    return { id: q.id, selected, ...(custom ? { custom } : {}) };
  }));
  const complete = () => answers().length > 0 && answers().every((a) => !!(a.selected.length || a.custom));
  async function submit() {
    if (complete() && (await reply({ answers: answers() }))) cache.delete(key);
  }
  async function cancel() {
    if (await reply({ cancel: true })) cache.delete(key);
  }
  if (terminal) keymap.bind({ "ctrl+enter": submit, escape: cancel, "ctrl+c": cancel }, { when: "always" });
  return (
    <View testID="question-card" class={terminal ? "px-2" : "rounded-[16px] bg-card p-4 gap-3"}>
      <If when={request().planMarkdown}><MarkdownView selectable markdown={markdownForDisplay(request().planMarkdown ?? "", false, t("Incomplete link", "链接不完整"))} /></If>
      <Each of={rows()} key={(q) => q.id}>
        {(q, i) => (
          <View class={terminal ? "" : "gap-2"}>
            <View class="flex-row items-center gap-2">
              <If when={questions().length > 1}><Text class="text-xs text-muted-foreground">{`${i() + 1}/${questions().length}`}</Text></If>
              <If when={q().header}><Text class="text-sm font-semibold text-muted-foreground">{q().header}</Text></If>
              <If when={q().multiSelect}><Text class="text-xs text-muted-foreground">{t("Select all that apply", "可多选")}</Text></If>
            </View>
            <Text class="font-semibold text-foreground">{q().question}</Text>
            <If when={detail(q())}><MarkdownView selectable markdown={markdownForDisplay(detail(q()) ?? "", false, t("Incomplete link", "链接不完整"))} /></If>
            <ChoiceRows options={q().options} multi={q().multiSelect} label={q().question} selected={draft()[i()].selected} disabled={busy()}
              change={(selected) => edit(i(), { selected, ...(plan(q()) ? { open: false } : {}) })} />
            <If when={!explicit(q())}>
              <If when={q().options.length}>
                <View class="flex-row"><Button size="small" variant="ghost" selected={draft()[i()].open}
                  label={plan(q()) ? t("Request changes", "继续修改计划") : t("Add a note or custom answer", "补充说明或自填答案")}
                  onPress={() => edit(i(), { open: !draft()[i()].open, ...(plan(q()) ? { selected: [] } : {}) })} /></View>
              </If>
              <If when={draft()[i()].open}>
                <Input {...inputLook()} testID={`answer-${q().id}`} value={draft()[i()].text} readonly={busy()}
                  masked={!!q().secret} autoComplete="off"
                  placeholder={plan(q()) ? t("Feedback", "修改建议") : t("Your answer", "你的回答")} onChange={({ value }) => edit(i(), { text: value })} />
              </If>
            </If>
          </View>
        )}
      </Each>
      <View class="flex-row items-center gap-2">
        <Button label={t("Cancel", "取消") + (terminal ? "  Esc" : "")} variant="ghost" onPress={cancel} disabled={busy()} />
        <Button label={t("Submit", "提交") + (terminal ? "  Ctrl+Enter" : "")} onPress={submit} disabled={!complete() || busy()} />
      </View>
    </View>
  );
}

export function QuestionCard(props: CardProps<UserQuestionRequest>) {
  return <Each of={[props.request()]} key={(q) => `${q.sessionId}:${q.eventId}`}>
    {(request) => <Questions store={props.store} request={request} />}
  </Each>;
}
