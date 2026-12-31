import { computed, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../../../../client/components/native/dialog";
import { Input, Menu, Radio, RadioGroup } from "nsh/base";
import { Action, Tool } from "../../../../../client/app/features/sessions/controls";
import {
  backdrop, Button, buttonLabel, dialogCard, dialogText, dialogTitle, inputLook, listRow, menuPopup,
  RadioRing, RowDivider, sectionSurface,
} from "../../../../../client/components/gallery-ui";
import { Markdown } from "../../../../../client/components/longbridge/markdown";
import type { ReviewComment } from "../../../../../client/app/features/review/types";
import type { ReviewData, Thread } from "./model";
import type { Actions } from "./remote";

const footer = { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" } as const;
const decisions = ["comment", "approve", "request-changes"] as const;
export type Draft = ReviewComment & { headSha: string; rangeStart?: string };

export function reviewDrafts() {
  return {
    pending: signal(""),
    comment: signal(""),
    lines: signal<Draft[]>([]),
    body: signal(""),
    decision: signal<ReviewData["reviewEvents"][number]>("comment"),
    uncertain: signal(false),
    viewed: signal(new Set<string>()),
  };
}
export type ReviewDrafts = ReturnType<typeof reviewDrafts>;

export function lineComment(item: Draft) {
  return { path: item.path, side: item.side === "new" ? "R" : "L", startLine: item.start, endLine: item.end, body: item.comment };
}

export function SubmitReview(props: {
  actions: Actions; data: ReviewData; drafts: ReviewDrafts; headSha: string; done: () => void; remove: (item: Draft) => void;
}) {
  const { t, run, busy } = props.actions;
  const visible = signal(false);
  const confirming = signal(false);
  const { body, decision, lines, uncertain } = props.drafts;
  const locked = () => busy() || uncertain();
  const allowed = (event: typeof decisions[number]) => props.data.reviewEvents.includes(event);
  const commentOnly = () => props.data.reviewEvents.length === 1 && allowed("comment");
  const pending = () => props.data.pendingReview;
  const labels = () => ({ comment: t("评论", "Comment"), approve: t("批准", "Approve"), "request-changes": t("请求更改", "Request changes") });
  const count = () => pending()?.comments ?? lines().length;
  const stale = () => props.headSha !== props.data.headSha || lines().some(draft => draft.rangeStart || draft.headSha !== props.headSha);
  const conflict = () => !!pending() && !!lines().length;
  const empty = () => !body().trim() && (decision() === "request-changes" || (decision() === "comment" && !count()));
  const blocked = () => stale() || conflict() || locked() || !props.data.viewerCanReview || !allowed(decision()) || empty() || confirming();
  const title = () => t("提交评审", "Submit review");
  const close = () => { visible.set(false); confirming.set(false); };
  const completed = () => {
    body.set("");
    decision.set("comment");
    close();
    props.done();
  };
  async function submit() {
    if (blocked()) return;
    const base = { headSha: props.headSha, body: body().trim(), event: decision() };
    const comments = lines().map(lineComment);
    const unknown = () => uncertain.set(true);
    const sent = pending()
      ? await run("reviewThreadWrite", { write: { ...base, kind: "submit-pending", review: pending()!.id } }, unknown)
      : await run("reviewSubmit", { request: { ...base, kind: "review", comments } }, unknown);
    if (sent) completed();
  }
  async function discard() {
    if (pending() && !await run("reviewThreadWrite", { write: { kind: "discard-pending", headSha: props.headSha, review: pending()!.id } })) return;
    completed();
  }
  return <>
    <Button testID="forge-submit-review" size="small" label={title() + (count() ? " (" + count() + ")" : "")} onPress={() => visible.set(true)} disabled={busy()} />
      <Dialog
        open={visible()}
        animation="fade"
        accessibilityLabel={title()}
        backdropStyle={backdrop()}
        style={{ ...dialogCard(520), maxHeight: "90%" }}
        closeOnEscape={!busy()}
        closeOnBackdropPress={!busy()}
        onOpenChange={({ open }) => {
          if (!open) close();
        }}
      >
      <View style={{ ...footer, justifyContent: "space-between" }}>
        <Text style={dialogTitle()}>{title()}</Text>
        <Tool name="close" label={t("关闭", "Close")} onPress={close} disabled={busy()} />
      </View>
      <Scroll keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentStyle={{ gap: 16 }}>
        <Text style={dialogText()}>{t(`待提交评论（${count()}）`, `Pending comments (${count()})`)}</Text>
        <Each of={lines()}>{item => (
          <View style={{ paddingTop: 6, gap: 4 }}>
            <RowDivider show />
            <View style={footer}>
              <Text style={{ ...dialogText(), flex: 1, numberOfLines: 1 }}>{item().path + ":" + item().end}</Text>
              <Button size="small" variant="ghost" label={t("移除", "Remove")} disabled={locked()} onPress={() => props.remove(item())} />
            </View>
            <Text style={{ ...buttonLabel(), userSelect: "text" }}>{item().comment}</Text>
          </View>
        )}</Each>
        <If when={confirming()}>
          <View style={{ ...sectionSurface(), ...footer, padding: 10 }}>
            <Text style={dialogText()}>{t(`丢弃待提交的评审及其中的 ${count()} 条评论？此操作无法撤销`, `Discard your pending review and its ${count()} comments? This cannot be undone.`)}</Text>
            <Button size="small" label={t("取消", "Cancel")} disabled={busy()} variant="secondary" onPress={() => confirming.set(false)} />
            <Button size="small" label={t("丢弃评审", "Discard review")} busy={busy()} variant="danger" onPress={() => void discard()} />
          </View>
        </If>
        <View style={{ gap: 8 }}>
          <Input testID="forge-review-summary" multiline autoFocus {...inputLook({ multiline: true, style: { height: 112 } })} value={body()}
            readonly={locked()} onChange={({ value }) => body.set(value)} placeholder={t("评审总结…", "Review summary…")} />
          <If when={decision() === "request-changes"}>
            <Text style={dialogText()}>{t("请求更改时，请填写评审总结", "Enter a review summary to request changes.")}</Text>
          </If>
        </View>
        <RadioGroup axis="horizontal" accessibilityLabel={title()} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Each of={decisions}>{event => {
            const disabled = () => locked() || !allowed(event());
            const checked = () => decision() === event();
            return <Radio class="group" checked={checked()} disabled={disabled()} onChange={() => decision.set(event())}
              {...listRow({ first: true, disabled, style: { marginHorizontal: 0, gap: 6 } })}>
              <RadioRing on={checked()} disabled={disabled()} />
              <Text style={buttonLabel()}>{labels()[event()]}</Text>
            </Radio>;
          }}</Each>
        </RadioGroup>
        <If when={commentOnly()}><Text style={dialogText()}>{t("此变更请求仅允许你发表评论。", "You can only comment on this change request.")}</Text></If>
        <If when={stale()}><Text style={dialogText()}>{t("提交已更新，请重新检查评审评论。", "The commit changed. Check your review comments again.")}</Text></If>
        <If when={conflict()}><Text style={dialogText()}>{t("请先处理本地评论草稿。", "Resolve local drafts before submitting the pending review.")}</Text></If>
        <If when={uncertain()}>
          <Text style={dialogText()}>{t("无法确认提交结果，请先在代码托管平台核对，避免重复发布。", "Check the submission outcome on the code host before trying again.")}</Text>
          <View style={footer}>
            <Button size="small" variant="secondary" label={t("在浏览器中查看", "View in browser")} onPress={() => void props.actions.open(props.actions.url)} />
            <Button testID="forge-review-reconcile" size="small" variant="secondary" label={t("已核对，允许重新提交", "Checked, allow resubmission")} onPress={() => uncertain.set(false)} />
          </View>
        </If>
      </Scroll>
      <View style={footer}>
        <If when={!!pending() && !conflict()}>
          <Button size="small" variant="secondary" label={t("丢弃评审", "Discard review")} disabled={locked() || confirming()} onPress={() => confirming.set(true)} />
          <View style={{ flex: 1 }} />
        </If>
        <Button size="small" variant="secondary" label={t("取消", "Cancel")} disabled={busy()} onPress={close} />
        <Button testID="forge-review-confirm" size="small" label={title()} disabled={blocked()} onPress={() => void submit()} />
      </View>
    </Dialog>
  </>;
}

export function Discussion(props: {
  thread: Thread; actions: Actions; refresh: () => void; headSha: string; quote: (text: string) => void; pending: boolean;
}) {
  const { run, t, store, busy } = props.actions;
  const thread = () => props.thread;
  const body = signal("");
  const edit = signal("");
  const remove = signal("");
  const replying = signal(false);
  const line = computed(() => thread().current?.endLine ?? thread().original?.endLine);
  const location = () => thread().path + (line() ? "#L" + line() : "");
  const cancel = () => { replying.set(false); edit.set(""); body.set(""); remove.set(""); };
  const write = async (request: Record<string, unknown>) => {
    if (await run("reviewThreadWrite", { write: { headSha: props.headSha, ...request } })) { cancel(); props.refresh(); }
  };
  const save = () => {
    if (!body().trim()) return;
    void write(edit() ? { kind: "edit-comment", comment: edit(), body: body().trim() }
      : { kind: "reply", thread: thread().id, pending: props.pending, body: body().trim() });
  };
  return (
    <View style={{ padding: 10, gap: 8 }}>
      <RowDivider show />
      <View style={{ ...footer, justifyContent: "space-between" }}>
        <Text style={dialogText()}>{location() + (thread().resolved ? t(" · 已解决", " · Resolved") : "")}</Text>
        <Button size="small" variant="ghost" label={t("引用到对话", "Quote in chat")} onPress={() => props.quote(location() + "\n" + thread().comments.map(item => item.body).join("\n"))} />
      </View>
      <Each of={thread().comments} key={item => item.id}>{item => (
        <View style={{ gap: 4 }}>
          <View style={{ ...footer, justifyContent: "space-between" }}>
            <Text style={dialogText()}>{(item().author?.login ?? "") + (item().pending ? t(" · 待提交", " · Pending") : "")}</Text>
            <Menu margin={8} align="end" {...menuPopup()} trigger={<Tool name="ellipsis" label={t("更多操作", "More actions")} disabled={busy()} />}>
              <Action label={t("添加到对话", "Add to chat")} onSelect={() => props.quote(location() + "\n" + item().body)} />
              <If when={item().viewerCanEdit}><Action label={t("编辑", "Edit")} onSelect={() => { cancel(); edit.set(item().id); body.set(item().body); }} /></If>
              <If when={item().viewerCanDelete}><Action danger label={t("删除", "Delete")} onSelect={() => remove.set(item().id)} /></If>
            </Menu>
          </View>
          <Markdown store={store} text={item().body} density="detail" />
          <If when={remove() === item().id}>
            <View style={footer}>
              <Button size="small" variant="secondary" label={t("取消", "Cancel")} onPress={() => remove.set("")} />
              <Button size="small" variant="danger" label={t("确认删除", "Confirm deletion")} disabled={busy()} onPress={() => void write({ kind: "delete-comment", comment: item().id })} />
            </View>
          </If>
        </View>
      )}</Each>
      <If when={replying() || !!edit()}>
        <Input multiline autoFocus {...inputLook({ multiline: true, style: { height: 72 } })} value={body()} readonly={busy()} onChange={({ value }) => body.set(value)} />
        <View style={footer}>
          <Button size="small" variant="ghost" label={t("取消", "Cancel")} onPress={cancel} disabled={busy()} />
          <Button size="small" label={edit() ? t("保存", "Save") : t("回复", "Reply")} disabled={busy() || !body().trim()} onPress={save} />
        </View>
      </If>
      <View style={footer}>
        <If when={thread().viewerCanReply && !replying() && !edit()}><Button label={t("回复", "Reply")} size="small" variant="ghost" onPress={() => replying.set(true)} /></If>
        <If when={thread().viewerCanResolve}>
          <Button label={thread().resolved ? t("重新打开讨论", "Unresolve conversation") : t("解决讨论", "Resolve conversation")}
            disabled={busy()} size="small" variant="secondary" onPress={() => void write({ kind: "resolve", thread: thread().id, resolved: !thread().resolved })} />
        </If>
      </View>
    </View>
  );
}
