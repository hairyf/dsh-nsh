import { computed, platform, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, Input, Popover } from "nsh/base";
import {
  Button, buttonGlyph, buttonLabel, buttonLook, colors, dialogText, Icon, inputLook, listRow, menuItemGlyph,
  menuItemLabel, menuItemNote, plainRow, popoverLook, sectionSurface, toneColor,
} from "../../../../../client/components/gallery-ui";
import { MergeAction, type ActionProps } from "./actions";
import type { Snapshot } from "./model";
import { read } from "./remote";
import { changeTint, checkGlyph, verdictTint } from "./tones";

const card = () => ({ ...sectionSurface(), paddingHorizontal: 12 });
const line = () => plainRow({ first: true, dense: true });

function Ask(props: ActionProps) {
  const { t, call, run, busy } = props.actions;
  const opened = signal(false);
  const query = signal("");
  const again = computed(() => props.snapshot.reviewers.filter(item => !item.requested && item.kind !== "bot" && item.verdict !== null));
  const search = signal(false);
  const searching = () => search() || !again().length;
  const candidates = read(() => opened() && searching() ? call<{ login: string; name: string | null }[]>("reviewReviewerCandidates", { query: query() }) : undefined);
  const ask = async (login: string, kind: string) => {
    opened.set(false);
    await run("reviewRequestReviews", { reviewers: [{ login, kind }] });
  };
  const title = () => t("请求评审", "Request review");
  const trigger = { size: "small", disabled: busy } as const;
  return <Popover open={opened()} onOpenChange={({ open }) => { query.set(""); search.set(false); opened.set(open); }} placement="bottom" align="start" margin={8}
    trigger={<NativeButton {...buttonLook("ghost", trigger)} testID="forge-request-review" disabled={busy()}>
      <Icon name="plus" {...buttonGlyph("ghost", trigger)} /><Text style={buttonLabel("ghost", trigger)}>{title()}</Text>
    </NativeButton>} popupStyle={popoverLook({ width: 265, compact: true })}>
    <If when={!searching()}>
      <Each of={again()} key={item => item.kind + item.login}>{person => (
        <Button label={t("重新请求 ", "Re-request ") + person().login} size="small" variant="ghost" disabled={busy()} onPress={() => void ask(person().login, person().kind)} />
      )}</Each>
      <Button label={t("请求其他人评审…", "Request someone else…")} size="small" variant="ghost" onPress={() => search.set(true)} />
    </If>
    <If when={searching()}>
      <Input testID="forge-search-reviewer" autoFocus={platform.desktop} {...inputLook()} value={query()} placeholder={t("搜索成员", "Search members")} onChange={({ value }) => query.set(value)} />
      <Scroll style={{ maxHeight: 240, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        <If when={candidates.loading()}><Text style={dialogText()}>{t("正在搜索…", "Searching…")}</Text></If>
        <If when={!!candidates.error()}><Button size="small" label={t("重试", "Retry")} variant="ghost" onPress={candidates.retry} /></If>
        <If when={!candidates.loading() && !candidates.error() && !candidates.data()?.length}>
          <Text style={dialogText()}>{t("没有匹配的成员", "No matching members")}</Text>
        </If>
        <Each of={candidates.loading() || candidates.error() ? [] : candidates.data() ?? []} key={item => item.login}>{person => (
          <Button label={[person().login, person().name].filter(Boolean).join(" · ")} size="small" variant="ghost" disabled={busy()} onPress={() => void ask(person().login, "user")} />
        )}</Each>
      </Scroll>
    </If>
  </Popover>;
}

export function Status(props: ActionProps & { changes: () => void }) {
  const { t, call, busy, run, open } = props.actions;
  const snap = () => props.snapshot;
  const moreChecks = signal(false);
  const moreReviewers = signal(false);
  const complete = read(() => snap().checksTruncated ? call<Snapshot>("reviewChecks", { headSha: snap().headSha }) : undefined);
  const checks = computed(() => complete.data()?.headSha === snap().headSha ? complete.data()!.checks : snap().checks);
  const groups = computed(() => [
    { states: ["failure"], label: t("失败", "Failed") },
    { states: ["pending"], label: t("进行中", "Running") },
    { states: ["cancelled"], label: t("已取消", "Cancelled") },
    { states: ["success"], label: t("通过", "Passed") },
    { states: ["neutral", "skipped"], label: t("跳过与其他", "Skipped and other") },
  ].map(({ states, label }) => ({ label, items: checks().filter(check => states.includes(check.state)) })));
  const attention = computed(() => groups().slice(0, 3).flatMap(group => group.items).slice(0, 5));
  const displayed = computed(() => moreChecks() ? groups().filter(group => group.items.length) : [{ label: "", items: attention() }]);
  const verdict = (value: string | null) => ({
    approved: t("已批准", "Approved"), "changes-requested": t("要求修改", "Changes requested"),
    commented: t("已评论", "Commented"), dismissed: t("已被撤销", "Dismissed"),
  }[value ?? ""] ?? "");
  const rollup = () => ({ none: t("没有检查", "No checks"), success: t("检查通过", "Checks passed"), pending: t("检查中", "Checks running"), failure: t("检查失败", "Checks failed") });
  const decision = () => ({ approved: t("已批准", "Approved"), "changes-requested": t("要求修改", "Changes requested"), "review-required": t("等待评审", "Review required"), none: t("尚未请求评审", "No reviews requested") });
  const mergeTint = () => {
    const item = snap();
    if (item.state !== "open") return changeTint(item.state);
    if (item.mergeability === "conflicting") return colors.danger;
    return item.mergeability === "mergeable" ? colors.up : colors.muted;
  };
  const merge = () => {
    if (snap().state === "merged") return t("已合并到 ", "Merged into ") + snap().baseBranch;
    if (snap().state === "closed") return t("已关闭", "Closed");
    if (snap().mergeability === "conflicting") return t(`与 ${snap().baseBranch} 有冲突`, `Conflicts with ${snap().baseBranch}`);
    return snap().mergeability === "mergeable" ? t("无冲突", "No conflicts") : t("正在检查冲突", "Checking for conflicts");
  };
  const fold = (count: number, expanded: boolean) => expanded ? t("收起", "Show less") : t(`显示全部 ${count} 项`, `Show all ${count}`);
  return <View testID="forge-status" style={{ gap: 6 }}>
    <View testID="forge-status-merge" style={card()}>
      <View style={line()}>
        <Icon name="merge" size={menuItemGlyph().size} tint={mergeTint()} />
        <Text style={{ ...buttonLabel(), flex: 1 }}>{merge()}</Text>
        <MergeAction actions={props.actions} snapshot={props.snapshot} update />
      </View>
    </View>
    <If when={snap().state === "open"}>
      <View testID="forge-status-checks" style={card()}>
        <View style={line()}>
          <Text style={{ ...dialogText(), flex: 1 }}>{t("检查", "Checks")}</Text>
          <Text style={{ ...buttonLabel(), color: toneColor(checkGlyph(snap().checksRollup).tone) }}>{rollup()[snap().checksRollup]}</Text>
        </View>
        <Each of={displayed()}>{group => <>
          <If when={!!group().label}><Text style={menuItemNote()}>{group().label + " · " + group().items.length}</Text></If>
          <Each of={group().items}>{check => (
            <NativeButton {...listRow({ first: true, disabled: () => !check().url })} disabled={!check().url} onPress={() => void open(check().url!)}>
              <Icon name={checkGlyph(check().state).name} size={menuItemGlyph().size} tint={toneColor(checkGlyph(check().state).tone)} />
              <Text style={menuItemLabel()}>{check().name}</Text>
            </NativeButton>
          )}</Each>
        </>}</Each>
        <If when={!!complete.error()}><Button variant="ghost" size="small" label={t("重试", "Retry")} onPress={complete.retry} /></If>
        <If when={checks().length > attention().length}><Button variant="ghost" size="small" label={fold(checks().length, moreChecks())} onPress={() => moreChecks.update(value => !value)} /></If>
        <If when={snap().canRerunChecks && checks().some(check => check.rerun && (check.state === "failure" || check.state === "cancelled"))}>
          <Button variant="ghost" size="small" label={t("重新运行失败的检查", "Re-run failed checks")} disabled={busy()}
            onPress={() => void run("reviewRerunChecks", { request: { headSha: snap().headSha } })} />
        </If>
      </View>
    </If>
    <If when={snap().state === "open" || !!snap().reviewers.length}>
      <View testID="forge-status-reviews" style={card()}>
        <View style={line()}>
          <Text style={{ ...dialogText(), flex: 1 }}>{t("评审", "Reviews")}</Text>
          <If when={snap().state === "open"}><Text style={{ ...buttonLabel(), color: verdictTint(snap().reviewDecision, colors.text) }}>{decision()[snap().reviewDecision]}</Text></If>
        </View>
        <Each of={snap().reviewers.slice(0, moreReviewers() ? undefined : 5)} key={item => item.kind + item.login}>{reviewer => (
          <View style={line()}>
            <Icon name="person" {...menuItemGlyph()} />
            <Text style={{ ...dialogText(), flex: 1, numberOfLines: 1 }}>{reviewer().login}</Text>
            <Text style={{ ...dialogText(), color: reviewer().requested ? colors.muted : verdictTint(reviewer().verdict) }}>
              {reviewer().requested ? t("待评审", "Requested") : verdict(reviewer().verdict)}
            </Text>
          </View>
        )}</Each>
        <If when={snap().reviewers.length > 5}><Button variant="ghost" size="small" label={fold(snap().reviewers.length, moreReviewers())} onPress={() => moreReviewers.update(value => !value)} /></If>
        <If when={snap().reviewersTruncated}><Button variant="ghost" size="small" label={t("评审者较多，完整列表请在浏览器中查看", "See all reviewers in browser")} onPress={() => void open(snap().url)} /></If>
        <If when={snap().canRequestReviews && snap().state === "open"}><Ask {...props} /></If>
      </View>
    </If>
    <If when={!!snap().unresolvedThreads || snap().threadsTruncated}>
      <Button size="small" variant="secondary" label={t(`${snap().unresolvedThreads} 个未解决的讨论`, `${snap().unresolvedThreads} unresolved threads`)} onPress={props.changes} />
    </If>
    <Each of={snap().state === "open" ? snap().closingIssues : []} key={issue => issue.url}>{issue => (
      <NativeButton {...buttonLook("secondary")} onPress={() => void open(issue().url)}><Text style={{ ...buttonLabel(), numberOfLines: 1 }}>{"#" + issue().number + " " + issue().title}</Text></NativeButton>
    )}</Each>
  </View>;
}
