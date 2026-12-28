import { computed, signal, Text, View } from "nsh";
import { Button as NativeButton, Input } from "nsh/base";
import {
  Button, buttonLabel, dialogText, DisclosureChevron, disclosureTriggerLook, Icon, inputLook, listRow,
  menuItemGlyph, menuItemNote, RowDivider, sectionSurface,
} from "../../../../../client/components/gallery-ui";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { Markdown } from "../../../../../client/components/longbridge/markdown";
import { ago, type Activity, type ActivityItem, type Description, type Translate } from "./model";
import { read, type Actions } from "./remote";
import { changeTint, verdictTint } from "./tones";
import type { ReviewDrafts } from "./review";

const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;

function timeline(items: ActivityItem[]) {
  const groups: ActivityItem[][] = [];
  for (const item of items) {
    const previous = groups.at(-1);
    if (item.kind === "commit" && previous?.[0].kind === "commit") previous.push(item);
    else groups.push([item]);
  }
  return groups;
}

function activityIcon(item: ActivityItem) {
  const size = menuItemGlyph().size;
  switch (item.kind) {
    case "review": {
      const name = item.verdict === "approved" ? "check-circle" : item.verdict === "changes-requested" ? "form" : "eye";
      return <Icon name={name} size={size} tint={verdictTint(item.verdict)} />;
    }
    case "merged": case "closed": case "reopened": case "converted-to-draft": {
      const state = item.kind === "reopened" ? "open" : item.kind === "converted-to-draft" ? "draft" : item.kind;
      return <Icon name="merge" size={size} tint={changeTint(state)} />;
    }
  }
}

function label(item: ActivityItem, t: Translate) {
  const actor = item.actor?.login ?? "";
  switch (item.kind) {
    case "other": return item.text;
    case "commit": return item.title;
    case "comment": return actor;
    case "review": {
      const verdict = item.verdict === "approved" ? t("批准了这些更改", "approved these changes")
        : item.verdict === "changes-requested" ? t("要求修改", "requested changes") : t("评审了", "reviewed");
      return actor + " " + verdict;
    }
    case "review-requested": return actor + t(" 请求评审 ", " requested review from ") + (item.reviewer ?? "");
    case "renamed": return actor + t(" 修改标题 ", " renamed ") + item.from + " → " + item.to;
    default: return actor + " " + ({
      merged: t("合并了这个变更请求", "merged this change request"), closed: t("关闭了这个变更请求", "closed this change request"),
      reopened: t("重新打开了这个变更请求", "reopened this change request"), "ready-for-review": t("标记为可以评审", "marked ready for review"),
      "converted-to-draft": t("转为草稿", "converted to draft"), "force-pushed": t("强制推送了分支", "force-pushed the branch"),
      "auto-merge-enabled": t("启用了自动合并", "enabled auto-merge"), "auto-merge-disabled": t("取消了自动合并", "disabled auto-merge"),
    })[item.kind];
  }
}

function descriptionMarkdown(description: Description) {
  let text = description.body.replace(/<img\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\1[^>]*>/gi, (tag, _quote, src) => {
    const alt = /\balt\s*=\s*["']([^"']*)/i.exec(tag)?.[1] ?? "";
    return `![${alt.replace(/[[\]]/g, "")}](${src})`;
  });
  for (const [source, signed] of Object.entries(description.images)) text = text.split(source).join(signed);
  return text;
}

export function Overview(props: {
  actions: Actions; description?: Description; descriptionError: string; retry: () => void; forge: string;
  now: number; updated: string; draft: ReviewDrafts["comment"]; openChanges: (commit?: string) => void;
}) {
  const { call, run, busy, pending, store, t } = props.actions;
  const stamp = computed(() => props.updated);
  const activity = read(() => {
    stamp();
    return call<Activity | null>("reviewActivity");
  });
  const groups = computed(() => timeline(activity.data()?.items ?? []));
  const body = computed(() => props.description && descriptionMarkdown(props.description));
  const { draft } = props;
  async function post() {
    const text = draft();
    if (!text.trim() || !activity.data()?.viewerCanComment || busy()) return;
    if (await run("reviewComment", { body: text.trim() })) {
      if (draft() === text) draft.set("");
      activity.retry();
    }
  }
  return (
    <View style={{ minWidth: 0, gap: 16 }}>
      <If when={!!props.descriptionError}>
        <Text style={dialogText()}>{props.descriptionError}</Text>
        <Button variant="ghost" label={t("重试", "Retry")} size="small" onPress={props.retry} />
      </If>
      <If when={!!props.description}>
        <If when={!!body()} else={<Text style={dialogText()}>{t("没有描述", "No description")}</Text>}>
          <Markdown store={store} text={body()!} density="detail" />
        </If>
      </If>
      <View style={{ marginTop: 8, paddingTop: 20, gap: 4 }}>
        <RowDivider show />
        <If when={!!activity.error()}>
          <Text style={dialogText()}>{activity.error()}</Text>
          <Button variant="ghost" label={t("重试", "Retry")} size="small" onPress={activity.retry} />
        </If>
        <If when={activity.data()?.truncated}><Text style={dialogText()}>{t("更早的动态没有列出", "Earlier activity is not shown")}</Text></If>
        <If when={!!activity.data() && !groups().length}><Text style={dialogText()}>{t("还没有动态", "No activity yet")}</Text></If>
        <Each of={groups()}>{group => {
          const first = () => group()[0];
          const expanded = signal(false);
          const comment = () => {
            const item = first();
            return item.kind === "review" || item.kind === "comment" ? item : undefined;
          };
          return <If when={first().kind === "commit"} else={
            <View style={{ gap: 4 }}>
              <View style={row}>
                {activityIcon(first())}
                <Text style={{ ...buttonLabel(), flex: 1 }}>{label(first(), t)}</Text>
                <Text style={dialogText()}>{ago(first().at, props.now, t)}</Text>
                <If when={!!comment()?.url}>
                  <Tool name="external" label={t("打开评论", "Open comment")} onPress={() => void props.actions.open(comment()!.url!)} />
                </If>
              </View>
              <If when={!!comment()?.body}><Markdown store={store} text={comment()!.body} density="detail" /></If>
              <If when={first().kind === "review"}>
                <Button variant="ghost" label={t("在变更中查看", "View in changes")} size="small" onPress={() => props.openChanges()} />
              </If>
            </View>
          }>
            <View>
              <NativeButton testID="forge-commits" onPress={() => expanded.update(open => !open)} {...disclosureTriggerLook({ first: true, style: { minHeight: 32, marginHorizontal: 0 } })}>
                <Icon name="minus" {...menuItemGlyph()} />
                <Text style={buttonLabel()}>{group().length + t(" 次提交", " commits")}</Text>
                <Text style={{ ...dialogText(), flex: 1 }}>{ago(group().at(-1)!.at, props.now, t)}</Text>
                <DisclosureChevron open={expanded()} />
              </NativeButton>
              <If when={expanded()}>
                <Each of={group().filter(item => item.kind === "commit")} key={commit => commit.sha}>{commit => (
                  <NativeButton onPress={() => props.openChanges(commit().sha)} {...listRow({ first: true, style: { marginHorizontal: 0 } })}>
                    <Text style={{ ...dialogText(), flex: 1 }}>{commit().title}</Text>
                    <Text style={buttonLabel()}>{commit().sha.slice(0, 7)}</Text>
                  </NativeButton>
                )}</Each>
              </If>
            </View>
          </If>;
        }}</Each>
      </View>
      <If when={activity.data()?.viewerCanComment}>
        <View style={{ ...sectionSurface(), padding: 6, gap: 6 }}>
          <Input testID="forge-comment" multiline value={draft()} placeholder={t("留下评论", "Leave a comment")}
            {...inputLook({ multiline: true, style: { minHeight: 76, maxHeight: 240 } })}
            onChange={({ value }) => draft.set(value)} onKeyDown={event => {
              if (event.key === "Enter" && !event.isComposing && (event.modifiers.control || event.modifiers.platform)) void post();
            }} />
          <View style={{ ...row, paddingLeft: 6 }}>
            <Text style={{ ...menuItemNote(), flex: 1, numberOfLines: 1 }}>{t(`将发布到 ${props.forge} · 支持 Markdown`, `Posts to ${props.forge} · Supports Markdown`)}</Text>
            <Text style={menuItemNote()}>Ctrl + Enter</Text>
            <Button testID="forge-post" label={t("评论", "Comment")} busy={pending() === "reviewComment"} size="small" disabled={busy() || !draft().trim()} onPress={() => void post()} />
          </View>
        </View>
      </If>
    </View>
  );
}
