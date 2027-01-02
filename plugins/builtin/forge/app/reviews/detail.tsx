import { computed, effect, linkedSignal, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button as NativeButton, Popover, Tabs, Tab } from "nsh/base";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { Stats } from "../../../../../client/app/features/review/parts";
import { Badge, Button, dialogText, dialogTitle, Icon, linkLook, menuItemNote, popupSurface, TabTitle, toneColor, underlineTabsLook } from "../../../../../client/components/gallery-ui";
import { ago, overallStatus, type CommitRange, type Description, type DetailFrame } from "./model";
import { checkGlyph } from "./tones";
import { read, requestActions, stream, type Panel } from "./remote";
import { StateChip, MergeAction, Links } from "./actions";
import { Status } from "./status";
import { Overview } from "./activity";
import { ChangesView } from "./changes";
import { conversation, type Conversation, Chat } from "./chat";
import { reviewDrafts, type ReviewDrafts } from "./review";

export type ReviewState = { chat: Conversation; drafts: ReviewDrafts };

interface Props {
  remote: Panel;
  url: string;
  providers: string[];
  narrow: boolean;
  now: number;
  reviews: Map<string, ReviewState>;
  hidden: boolean;
  toggleList: () => void;
  back: () => void;
  configure?: () => void;
  openSession?: (id: string) => void;
}

const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const tabs = ["summary", "changes", "chat"] as const;
type ReviewTab = typeof tabs[number];

export function ReviewDetail(props: Props) {
  const { remote, url } = props;
  const { t } = remote;
  const state = props.reviews.get(url) ?? { chat: conversation(), drafts: reviewDrafts() };
  props.reviews.set(url, state);
  const { chat, drafts } = state;
  const actions = requestActions(remote, url, drafts.pending);
  const detail = stream<DetailFrame>(remote, "reviewChangeRequest", () => ({ url }));
  const valid = () => {
    const frame = detail.frame();
    return frame && frame.url === url && props.providers.includes(frame.ref.repository.forge) && frame.forge;
  };
  const snapshot = () => valid() ? detail.frame()?.snapshot : null;
  const snap = () => snapshot()!;
  const stamp = computed(() => snapshot()?.updatedAt);
  const description = read(() => stamp() ? actions.call<Description>("reviewDescription") : undefined);
  const expires = computed(() => description.data()?.imagesExpireAt);
  effect(() => {
    const time = Date.parse(expires() ?? "");
    if (!Number.isFinite(time)) return;
    const timer = setTimeout(description.retry, Math.max(time - Date.now() - 30000, 0));
    return () => clearTimeout(timer);
  });
  const width = signal(0);
  const tab = signal<ReviewTab>("summary");
  const strip = underlineTabsLook();
  const fold = signal(false);
  const folded = () => props.narrow && fold();
  let changesFolded = false;
  let lowest: number | undefined = 0;
  let manual = false;
  function toggleFold() {
    manual = !fold();
    lowest = undefined;
    fold.set(!fold());
  }
  function scroll(top: number, content: number, height: number) {
    if (!props.narrow || tab() === "chat") return;
    if (fold()) {
      if (top <= 0 && (!manual || content > height)) { lowest = 0; fold.set(false); }
      return;
    }
    lowest = Math.min(top, lowest ?? top);
    if (top > lowest + 48 && content - windowSize().height >= top) { manual = false; fold.set(true); }
  }
  const hideStatus = signal(false);
  const loadedChanges = signal(false);
  const commit = signal<CommitRange | null>(null);
  const dock = computed(() => width() >= 800 && tab() === "summary");
  const floating = linkedSignal((): boolean => {
    dock();
    return false;
  });
  const failure = () => detail.frame()?.update?.failure;
  const failed = () => !!detail.error() || !!failure() || (!!detail.frame() && !valid());
  const unknownHost = () => detail.error().includes("forgePanel/unrecognized-url") || (!!detail.frame() && !valid());
  const tabsText = () => ({ summary: t("概要", "Summary"), changes: t("变更", "Changes"), chat: t("对话", "Chat") });
  const select = (next: ReviewTab) => {
    if (next === tab()) return;
    floating.set(false);
    if (next === "changes") loadedChanges.set(true);
    if (tab() === "changes") changesFolded = fold();
    lowest = 0;
    manual = false;
    fold.set(next === "chat" || (next === "changes" && changesFolded));
    tab.set(next);
  };
  const changes = (sha = "") => { commit.set(sha ? { from: sha, to: sha } : null); select("changes"); };
  const quote = (text: string) => {
    chat.quote.update(previous => [previous, text].filter(Boolean).join("\n\n"));
    select("chat");
  };
  const refresh = async () => {
    if (detail.error()) { detail.retry(); return; }
    if (await actions.run("reviewPoll")) description.retry();
  };
  const toggle = () => (
    <Tool testID="forge-list-toggle" name={props.narrow ? "back" : "sidebar"}
      label={props.narrow ? t("返回列表", "Back to list") : props.hidden ? t("显示列表", "Show list") : t("隐藏列表", "Hide list")}
      onPress={() => props.narrow ? props.back() : props.toggleList()} />
  );
  const status = () => <Status actions={actions} snapshot={snap()} changes={() => { floating.set(false); changes(); }} />;
  const repository = () => snap().ref.repository.owner + "/" + snap().ref.repository.name + " #" + snap().ref.number;
  const label = () => detail.frame()?.forge?.label ?? "";
  const metadata = () => {
    const created = description.data()?.createdAt;
    return [snap().author, created && ago(created, props.now, t) + t("创建", ""), ago(snap().updatedAt, props.now, t) + t("更新", ""),
      snap().headBranch + " → " + snap().baseBranch].filter(Boolean).join(" · ");
  };
  const outcome = computed(() => checkGlyph(snapshot() ? overallStatus(snap()) : "neutral"));
  const statusTool = (open: boolean, onPress?: () => void) => <Tool testID="forge-status-toggle" name="check-circle" selected={open}
    renderIcon={({ size }) => <Icon name={outcome().name} size={size} tint={toneColor(outcome().tone)} />}
    label={t("状态", "Status")} onPress={onPress} />;
  return (
    <View testID="forge-detail" style={{ flex: 1, minWidth: 0 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <If when={!snapshot()}>
        <View style={{ ...row, padding: 12 }}>{toggle()}<View style={{ flex: 1 }} />
          <Links actions={actions} href={url} compact={width() < 760} label={label()} refresh={() => void refresh()} />
        </View>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 20, gap: 8 }}>
          <If when={unknownHost()}>
            <Text style={dialogText()}>{t("未知的代码托管平台", "Unknown code host")}</Text>
            <Text style={dialogText()}>{t("此链接的主机尚未添加到代码托管组件", "The link's host has not been added to a code host component")}</Text>
            <If when={!!props.configure}><Button label={t("添加主机…", "Add host…")} size="small" variant="secondary" onPress={() => props.configure?.()} /></If>
          </If>
          <If when={!unknownHost()}>
            <Text style={dialogText()}>{failed() ? (failure()?.code === "not-found" ? t("变更请求不存在或没有访问权限", "Change request not found or inaccessible")
              : t("变更请求读取失败", "Could not read change request")) : t("正在读取变更请求", "Reading the change request")}</Text>
            <If when={failed()}>
              <Text style={dialogText()}>{detail.error() || failure()?.message || t("未知的代码托管平台", "Unknown code host")}</Text>
              <Button label={t("重试", "Retry")} size="small" variant="secondary" onPress={detail.retry} />
              <Button label={t("在浏览器中打开", "Open in browser")} size="small" variant="secondary" onPress={() => void actions.open(url)} />
            </If>
          </If>
        </View>
      </If>
      <If when={!!snapshot()}>
        <View style={{ paddingTop: 12, paddingHorizontal: props.narrow ? 12 : 20 }}>
          <View style={strip.rule} />
          <View style={{ ...row, flexWrap: "wrap", minHeight: 32 }}>
            {toggle()}
            <StateChip actions={actions} snapshot={snap()} />
            <NativeButton {...linkLook()} onPress={() => void actions.open(snap().url)} style={{ flexShrink: 1, minWidth: 40, alignSelf: "center" }}>
              <Text style={{ ...menuItemNote(), numberOfLines: 1 }}>{repository()}</Text>
            </NativeButton>
            <View style={{ ...row, flex: 1, minWidth: 0, overflow: "hidden" }}>
              <Each of={description.data()?.labels ?? []} key={tag => tag.name}>{tag => (
                <Badge label={tag().name} />
              )}</Each>
            </View>
            <View style={{ ...row, marginLeft: "auto" }}>
              <If when={!folded()}><MergeAction actions={actions} snapshot={snap()} /></If>
              <Links actions={actions} href={snap().url} compact={width() < 760} label={label()} refresh={() => void refresh()} />
              <If when={props.narrow}><Tool name={folded() ? "chevron-down" : "chevron-up"} label={folded() ? t("展开标题", "Expand title") : t("收起标题", "Collapse title")} onPress={toggleFold} /></If>
            </View>
          </View>
          <If when={!folded()}>
            <Text style={{ ...dialogTitle(), marginTop: 8, marginBottom: 4 }}>{snap().title}</Text>
            <Text style={dialogText()}>{metadata()}</Text>
          </If>
          <If when={failed()}><Text style={dialogText()}>{detail.error() || failure()?.message || ""}</Text></If>
          <View style={{ ...row, marginTop: 8, gap: 0, flexWrap: "wrap" }}>
            <Tabs accessibilityLabel={t("变更请求详情", "Change request details")} style={strip.style} indicatorStyle={strip.indicatorStyle}>
              <Each of={tabs}>{name => (
                <Tab {...strip.tab({ selected: () => tab() === name() })} testID={"forge-tab-" + name()} selected={tab() === name()} onPress={() => select(name())}>
                  <View style={{ ...row, gap: 6 }}>
                    <TabTitle underline name={tabsText()[name()]} selected={tab() === name()} />
                    <If when={name() === "changes"}><Stats added={snap().additions} removed={snap().deletions} /></If>
                  </View>
                </Tab>
              )}</Each>
            </Tabs>
            <View style={{ flex: 1 }} />
            <If when={dock()} else={
              <Popover open={floating()} onOpenChange={({ open }) => floating.set(open)} trigger={statusTool(floating())}
                align="end" placement="bottom" margin={10} offset={8} popupStyle={{ ...popupSurface(), width: Math.min(360, windowSize().width - 32) }}>
                <Scroll style={{ maxHeight: windowSize().height * 0.65, flexShrink: 1 }} contentStyle={{ padding: 8 }}>{status()}</Scroll>
              </Popover>
            }>{statusTool(!hideStatus(), () => hideStatus.update(value => !value))}</If>
          </View>
        </View>
        <View style={{ flex: 1, minHeight: 0, display: tab() === "summary" ? "flex" : "none", flexDirection: "row", gap: 24,
          paddingHorizontal: props.narrow ? 12 : 20, paddingTop: props.narrow ? 12 : 16 }}>
          <Scroll keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentStyle={{ paddingBottom: 24 }}
            onScroll={e => { if (tab() === "summary") scroll(e.offset.y, e.contentSize.height, e.size.height); }}>
            <Overview draft={drafts.comment} actions={actions} description={description.data()} descriptionError={description.error()} retry={description.retry}
              forge={label()} now={props.now} updated={stamp() + "-" + detail.frame()!.reviewRevision} openChanges={changes} />
          </Scroll>
          <If when={dock() && !hideStatus()}><Scroll style={{ width: 340 }} contentStyle={{ paddingBottom: 24 }}>{status()}</Scroll></If>
        </View>
        <If when={loadedChanges()}>
          <View style={{ flex: 1, minHeight: 0, flexDirection: "column", display: tab() === "changes" ? "flex" : "none" }}>
            <ChangesView drafts={drafts} actions={actions} headSha={snap().headSha} revision={detail.frame()!.reviewRevision}
              commit={commit()} select={commit.set} quote={quote} active={tab() === "changes"} scroll={scroll} />
          </View>
        </If>
        <If when={tab() === "chat"}><Chat remote={remote} snapshot={snap()} state={chat} openSession={props.openSession} /></If>
      </If>
    </View>
  );
}
