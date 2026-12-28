import { computed, signal, Text, View } from "nsh";
import { Button as NativeButton, Menu, MenuItem } from "nsh/base";
import { Action, Separator, Tool } from "../../../../../client/app/features/sessions/controls";
import {
  Button, buttonGlyph, buttonLabel, buttonLook, Icon, MenuLabel, menuItemGlyph, menuItemLabel, menuItemLook, menuItemNote, menuPopup, Tip,
} from "../../../../../client/components/gallery-ui";
import type { Actions } from "./remote";
import { lifecycle, type Method, type Snapshot } from "./model";
import { changeTint } from "./tones";

export interface ActionProps { actions: Actions; snapshot: Snapshot }

function Choice(props: { text: string; detail?: string; chosen: boolean; choose: () => void }) {
  return <MenuItem closeOnSelect={false} checked={props.chosen} accessibilityLabel={props.text}
    onSelect={props.choose} {...menuItemLook({ tall: !!props.detail })}>
    <View style={{ flex: 1 }}>
      <Text style={menuItemLabel()}>{props.text}</Text>
      <If when={!!props.detail}><Text style={menuItemNote()}>{props.detail ?? ""}</Text></If>
    </View>
    <If when={props.chosen}><Icon name="check" {...menuItemGlyph()} /></If>
  </MenuItem>;
}

export function StateChip(props: ActionProps) {
  const { t, run, busy } = props.actions;
  const closing = signal(false);
  const life = () => lifecycle(props.snapshot);
  const tint = () => changeTint(life());
  const names = () => ({ open: t("开放", "Open"), draft: t("草稿", "Draft"), closed: t("关闭", "Closed"), merged: t("已合并", "Merged") });
  const after = { ready: "open", draft: "draft", close: "closed", reopen: "open" } as const;
  const stateLook = { size: "small", disabled: () => busy() || !changes().length } as const;
  const changes = () => props.snapshot.stateChanges ?? [];
  return (
    <Menu margin={8} offset={4} {...menuPopup({ minWidth: 150 })} onOpenChange={() => closing.set(false)} trigger={
      <NativeButton testID="forge-state" disabled={busy() || !changes().length} accessibilityLabel={names()[life()]}
        {...buttonLook("secondary", stateLook)}>
        <Icon name="merge" size={buttonGlyph("secondary", stateLook).size} tint={tint()} />
        <Text style={{ ...buttonLabel("secondary", stateLook), color: tint() }}>{names()[life()]}</Text>
        <If when={!!changes().length}><Icon name="chevron-down" size={buttonGlyph("secondary", stateLook).size} tint={tint()} /></If>
      </NativeButton>
    }>
      <Choice text={names()[life()]} chosen={!closing()} choose={() => closing.set(false)} />
      <Each of={changes()} key={change => change}>{change => (
        <If when={change() === "close"} else={
          <Action label={names()[after[change()]]} onSelect={() => void run("reviewChangeState", { change: change() })} />
        }>
          <Choice text={names().closed} chosen={closing()} choose={() => closing.set(true)} />
        </If>
      )}</Each>
      <If when={closing() && changes().includes("close")}>
        <Separator />
        <Action testID="forge-close-confirm" label={t("确认关闭 #", "Close #") + props.snapshot.ref.number} danger
          onSelect={() => void run("reviewChangeState", { change: "close" })} />
      </If>
    </Menu>
  );
}

export function MergeAction(props: ActionProps & { update?: boolean }) {
  const { t, busy, run } = props.actions;
  const snapshot = () => props.snapshot;
  const base = () => snapshot().baseBranch;
  const number = () => "#" + snapshot().ref.number;
  const methods = () => props.update ? snapshot().branchUpdates : snapshot().mergeMethods;
  const selected = signal<Method | undefined>(undefined);
  const confirmed = signal("");
  const stale = () => confirmed() !== snapshot().headSha;
  const mode = computed(() => {
    if (snapshot().state !== "open") return "hidden";
    if (props.update) return methods().length ? "update" : "hidden";
    if (snapshot().draft) return "ready";
    if (snapshot().mergeReady && methods().length) return "merge";
    if (snapshot().autoMerge?.enabled) return "cancel";
    return snapshot().autoMerge?.canEnable && methods().length ? "auto" : "blocked";
  });
  const chosen = () => selected() && methods().includes(selected()!) ? selected()! : methods()[0];
  const label = () => ({
    hidden: "", blocked: t("合并", "Merge"), merge: t("合并", "Merge"), auto: t("自动合并", "Auto-merge"),
    cancel: t("已启用自动合并", "Auto-merge enabled"), update: t("更新分支", "Update branch"), ready: t("标记为可评审", "Mark ready for review"),
  })[mode()];
  const confirmText = () => {
    if (stale()) return t("提交已更新，请重新检查后再打开合并菜单", "The commit changed. Check it and reopen the menu.");
    if (mode() === "auto") return t("启用自动合并", "Enable auto-merge");
    return props.update ? t("确认更新", "Confirm update") : t("确认合并", "Confirm merge");
  };
  const methodName = () => ({ merge: t("创建合并提交", "Create a merge commit"), squash: t("压缩合并", "Squash and merge"), rebase: t("变基合并", "Rebase and merge") });
  const methodNote = () => ({
    merge: t("保留全部提交，并新增一个合并提交", "Keep all commits and add a merge commit"),
    squash: t("把全部提交压缩成一个提交", "Squash all commits into one"),
    rebase: t("把提交逐个变基到 ", "Rebase each commit onto ") + base(),
  });
  const confirm = () => {
    if (stale() || !chosen()) return;
    const request = { method: chosen(), headSha: confirmed() };
    if (mode() === "auto") void run("reviewSetAutoMerge", { request: { ...request, enabled: true } });
    if (mode() === "merge") void run("reviewMerge", request);
    if (mode() === "update") void run("reviewUpdateBranch", request);
  };
  const blocked = () => mode() === "blocked" || busy();
  const blockers = () => [
    snapshot().mergeability === "conflicting" && t("有合并冲突", "Has merge conflicts"),
    snapshot().reviewDecision === "changes-requested" && t("评审者要求修改", "Changes were requested"),
    snapshot().reviewDecision === "review-required" && t("需要通过评审", "A review is required"),
    snapshot().checksRollup === "failure" && t("检查未通过", "Checks failed"),
    snapshot().checksRollup === "pending" && t("检查还在进行", "Checks are running"),
  ].filter(Boolean).join(t("，", ", ")) || t("代码托管平台现在不允许合并", "The code host does not allow a merge now");
  const variant = () => props.update || mode() === "auto" || mode() === "cancel" ? "secondary" as const : "primary" as const;
  const options = { disabled: blocked };
  return <>
    <If when={mode() === "ready"}>
      <Button size="small" label={label()} testID="forge-mark-ready" disabled={busy()} onPress={() => void run("reviewMarkReady")} />
    </If>
    <If when={mode() !== "hidden" && mode() !== "ready"}>
      <Menu margin={8} offset={4} align="end" {...menuPopup({ minWidth: 232 })}
        onOpenChange={({ open }) => { if (open) confirmed.set(snapshot().headSha); }} trigger={
          <NativeButton disabled={blocked()} testID={props.update ? "forge-update" : "forge-merge"} accessibilityLabel={label()}
            tooltip={<Tip label={mode() === "blocked" ? blockers() : label()} />}
            {...buttonLook(variant, options)}>
            <Text style={buttonLabel(variant, options)}>{label()}</Text>
            <If when={!blocked()}><Icon name="chevron-down" {...buttonGlyph(variant, options)} /></If>
          </NativeButton>
        }>
        <If when={mode() === "cancel"}>
          <MenuLabel text={t("满足合并条件后自动合并到 ", "Automatically merge into ") + base()} />
          <If when={!!snapshot().autoMerge?.enabledBy}><MenuLabel text={t("启用者 ", "Enabled by ") + snapshot().autoMerge?.enabledBy} /></If>
          <If when={snapshot().autoMerge?.canDisable}>
            <Action label={t("取消自动合并", "Cancel auto-merge")} onSelect={() => void run("reviewSetAutoMerge", { request: { enabled: false } })} />
          </If>
        </If>
        <If when={mode() === "merge" || mode() === "auto" || mode() === "update"}>
          <MenuLabel text={props.update ? snapshot().headBranch + " ← " + base() : t(`将 ${number()} 合并到 ${base()}`, `Merge ${number()} into ${base()}`)} />
          <Each of={methods()} key={method => method}>{method => <Choice text={methodName()[method()]} detail={methodNote()[method()]}
            chosen={method() === chosen()} choose={() => selected.set(method())} />}</Each>
          <Separator />
          <Action testID="forge-merge-confirm" label={confirmText()} disabled={stale() || busy()} onSelect={confirm} />
        </If>
      </Menu>
    </If>
  </>;
}

export function Links(props: { actions: Actions; compact: boolean; label: string; refresh: () => void; href: string }) {
  const { t, copy, open, busy } = props.actions;
  const external = () => props.label ? t("在 ", "Open on ") + props.label + t(" 打开", "") : t("在浏览器中打开", "Open in browser");
  const copyUrl = () => void copy(props.href);
  const visit = () => void open(props.href);
  return <If when={props.compact} else={
    <View style={{ flexDirection: "row", gap: 2 }}>
      <Tool name="external" label={external()} onPress={visit} />
      <Tool name="copy" label={t("复制链接", "Copy link")} onPress={copyUrl} />
      <Tool name="reload" label={t("刷新", "Refresh")} disabled={busy()} onPress={props.refresh} />
    </View>
  }>
    <Menu {...menuPopup()} align="end" margin={8} trigger={<Tool name="ellipsis" label={t("更多操作", "More actions")} />}>
      <Action label={external()} onSelect={visit} />
      <Action label={t("复制链接", "Copy link")} onSelect={copyUrl} />
      <Action label={t("刷新", "Refresh")} disabled={busy()} onSelect={props.refresh} />
    </Menu>
  </If>;
}
