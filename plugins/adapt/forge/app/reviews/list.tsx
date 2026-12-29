import { computed, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, Input, Menu, Submenu } from "nsh/base";
import { Action, Separator, Tool } from "../../../../../client/app/features/sessions/controls";
import {
  Button, buttonGlyph, buttonLabel, buttonLook, dialogText, DisclosureChevron, disclosureTriggerLook, Icon,
  iconButtonGlyph, inputLook, menuItemLabel, menuItemNote, MenuLabel, menuPopup, RowLabel, sectionSurface,
  Status, SubmenuBack, SubmenuRow, Tip, toastTitle,
} from "../../../../../client/components/gallery-ui";
import { age, filters, pastedUrl, reviewHint, sections, states, summaryTime, summaryTone } from "./model";
import { changeTint, checkGlyph, verdictTint } from "./tones";
import type { Filter, Host, ListFrame, Query, Repository, Summary, Translate } from "./model";
import { stream, type Panel } from "./remote";
import { forgeTools, missingTool } from "../settings/hosts";

const row = { flexDirection: "row", alignItems: "center" } as const;
const id = (repo: Repository) => repo.host + "/" + repo.owner + "/" + repo.name;

function choices() {
  const query = signal<Query>({ repository: null, author: null, states: ["open"], order: "updated" });
  const host = signal("");
  const compact = signal(false);
  const direct = signal(false);
  const authors = signal<string[]>([]);
  const repositories = signal<Repository[]>([]);
  const hosts = signal<string[]>([]);
  function listed(frame: ListFrame) {
    if (query().repository || query().author) return;
    const lists = frame.hosts.flatMap(source => Object.values(source.lists));
    const items = lists.flatMap(list => list.items ?? []);
    const partial = frame.reading || lists.some(list => list.failure || !list.items);
    const repos = new Map<string, Repository>();
    if (partial) for (const repo of repositories()) repos.set(id(repo), repo);
    const names = new Set<string>(partial ? authors() : []);
    for (const item of items) {
      const { host, owner, name } = item.ref.repository;
      repos.set(id(item.ref.repository), { host, owner, name });
      if (item.author) names.add(item.author.login);
    }
    hosts.set(frame.hosts.map(source => source.host));
    authors.set([...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    repositories.set([...repos.values()].sort((a, b) => id(a).localeCompare(id(b))));
  }
  function scope(name: string, repository: Repository | null = null) {
    host.set(name);
    if (query().repository !== repository) query.update(previous => ({ ...previous, repository }));
  }
  return { query, host, compact, direct, authors, repositories, hosts, listed, scope };
}

function Filters(props: { choices: ReturnType<typeof choices>; t: Translate }) {
  const { t, choices: pick } = props;
  const { query, host, compact, direct } = pick;
  const active = () => !!host() || !!query().author || direct() || query().states.join() !== "open";
  const stateNames = () => ({ open: t("开放", "Open"), merged: t("已合并", "Merged"), closed: t("关闭", "Closed") });
  const orderNames = () => ({ updated: t("最近更新", "Recently updated"), newest: t("最新创建", "Newest"), oldest: t("最早创建", "Oldest") });
  const orderLabel = () => t("排序", "Sort by") + "   " + orderNames()[query().order];
  const authorLabel = () => t("作者", "Author") + "   " + (query().author ?? t("全部作者", "All authors"));
  const repoLabel = () => {
    const repo = query().repository;
    return t("仓库", "Repository") + "   " + (repo ? repo.owner + "/" + repo.name : host() || t("全部仓库", "All repositories"));
  };
  const toggle = (state: Query["states"][number]) => {
    const shown = query().states;
    const next = states.filter(name => (name === state) !== shown.includes(name));
    if (next.length) query.update(old => ({ ...old, states: next }));
  };
  return (
    <Menu align="end" margin={8} offset={4} {...menuPopup({ minWidth: 218 })}
      trigger={<Tool testID="forge-filter" selected={active()} name="sliders" label={t("筛选", "Filter")} />}>
      <MenuLabel text={t("视图", "View")} />
      <Action label={t("详细", "Detailed")} checked={!compact()} onSelect={() => compact.set(false)} />
      <Action label={t("紧凑", "Compact")} checked={compact()} onSelect={() => compact.set(true)} />
      <Separator />
      <MenuLabel text={t("排序方式", "Order")} />
      <Submenu offset={4} trigger={<SubmenuRow label={orderLabel()} />} back={<SubmenuBack label={t("返回", "Back")} />}>
        <Each of={["updated", "newest", "oldest"] as Query["order"][]}>{order => (
          <Action label={orderNames()[order()]} checked={query().order === order()} onSelect={() => query.update(old => ({ ...old, order: order() }))} />
        )}</Each>
      </Submenu>
      <Separator />
      <MenuLabel text={t("状态", "State")} />
      <Each of={states}>{state => (
        <Action label={stateNames()[state()]} checked={query().states.includes(state())}
          disabled={query().states.length === 1 && query().states.includes(state())} onSelect={() => toggle(state())} />
      )}</Each>
      <Separator />
      <MenuLabel text={t("仓库", "Repository")} />
      <Submenu offset={4} trigger={<SubmenuRow label={repoLabel()} />} back={<SubmenuBack label={t("返回", "Back")} />}>
        <Action label={t("全部仓库", "All repositories")} checked={!host()} onSelect={() => pick.scope("")} />
        <Separator />
        <Each of={pick.hosts()} key={name => name}>{name => <>
          <If when={pick.hosts().length > 1}>
            <Action label={name()} checked={host() === name() && !query().repository} onSelect={() => pick.scope(name())} />
          </If>
          <Each of={pick.repositories().filter(repo => repo.host === name())} key={id}>{repo => (
            <Action label={repo().owner + "/" + repo().name} checked={!!query().repository && id(query().repository!) === id(repo())}
              onSelect={() => pick.scope(name(), repo())} />
          )}</Each>
        </>}</Each>
      </Submenu>
      <Separator />
      <MenuLabel text={t("作者", "Author")} />
      <Submenu offset={4} trigger={<SubmenuRow label={authorLabel()} />} back={<SubmenuBack label={t("返回", "Back")} />}>
        <Action label={t("全部作者", "All authors")} checked={!query().author} onSelect={() => query.update(old => ({ ...old, author: null }))} />
        <Separator />
        <Each of={pick.authors()} key={login => login}>{login => (
          <Action label={login()} checked={query().author === login()} onSelect={() => query.update(old => ({ ...old, author: login() }))} />
        )}</Each>
      </Submenu>
      <Separator />
      <MenuLabel text={t("评审请求", "Review requests")} />
      <Action label={t("包含团队请求", "Include team requests")} checked={!direct()} onSelect={() => direct.set(false)} />
      <Action label={t("只看直接请求我的", "Only requests made of me")} checked={direct()} onSelect={() => direct.set(true)} />
    </Menu>
  );
}

function Item(props: { t: Translate; filter: Filter; item: Summary; compact: boolean;
  selected: boolean; select: (url: string) => void; now: number; order: Query["order"] }) {
  const item = () => props.item;
  const hint = () => reviewHint(item(), props.filter, props.t);
  const subtitle = () => item().ref.repository.name + "#" + item().ref.number +
    (item().author ? " · " + item().author!.login : "");
  const elapsed = () => age(summaryTime(item(), props.order), props.now, props.t);
  return (
    <NativeButton testID={"forge-item-" + props.filter + "-" + item().ref.number} accessibilityLabel={item().title}
      onPress={() => props.select(item().url)} selected={props.selected}
      tooltip={<Tip label={[item().title, subtitle(), hint()?.text].filter(Boolean).join(" · ")} />}
      {...buttonLook("ghost", { selected: () => props.selected, style: () => ({ height: "auto", alignItems: props.compact ? "center" : "flex-start",
        gap: 8, paddingHorizontal: 8, paddingVertical: 8 }) })}>
      <View style={{ flexShrink: 0 }}>
        <Icon name="merge" size={buttonGlyph("ghost").size} tint={changeTint(summaryTone(item()))} />
        <If when={item().state === "open" && item().checksRollup !== "none"}>
          <View style={{ position: "absolute", left: "60%", top: "30%", pointerEvents: "none" }}>
            <Status label="" tone={checkGlyph(item().checksRollup).tone} />
          </View>
        </If>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={menuItemLabel()}>{item().title}</Text>
        <If when={!props.compact}>
          <View style={{ ...row, gap: 8 }}>
            <Text style={{ ...menuItemNote(), flex: 1, minWidth: 0, numberOfLines: 1 }}>{subtitle()}</Text>
            <If when={hint()}>{note => <Text style={{ ...menuItemNote(), color: verdictTint(note().verdict),
              maxWidth: "48%", numberOfLines: 1 }}>{note().text}</Text>}</If>
            <Text style={{ ...menuItemNote(), numberOfLines: 1 }}>{elapsed()}</Text>
          </View>
        </If>
      </View>
      <If when={props.compact}><Text style={menuItemNote()}>{elapsed()}</Text></If>
    </NativeButton>
  );
}

function Failure(props: { host: Host; remote: Panel; configure?: () => void }) {
  const { t, copy } = props.remote;
  const failure = () => filters.map((filter) => props.host.lists[filter]?.failure).find(Boolean);
  const command = () => (failure()?.code === "unauthenticated" ? props.host.signIn : null);
  function reason() {
    const error = failure();
    if (!error) return "";
    const { host, forge } = props.host;
    if (error.code === "unauthenticated")
      return t(
        `登录 ${host} 后才能列出你的变更请求`,
        `Sign in to ${host} to list your change requests`,
      );
    if (error.code === "tool-missing" && (forge === "github" || forge === "gitlab"))
      return missingTool(t, forgeTools[forge]);
    const message =
      error.code === "rate-limited"
        ? t(
            "代码托管平台暂时限制了请求，稍后会自动重试",
            "The code host is limiting requests. Retrying shortly.",
          )
        : error.message;
    return t(
      `读取 ${host} 的列表失败：${message}`,
      `Couldn't read the list on ${host}: ${message}`,
    );
  }
  return (
    <If when={!!failure()}>
      <View style={{ ...sectionSurface(), paddingHorizontal: 10, paddingVertical: 8, gap: 6 }}>
        <Text style={dialogText()}>{reason()}</Text>
        <If when={!!command()}>
          <View style={row}>
            <Text style={{ ...dialogText(), flex: 1 }}>{command() ?? ""}</Text>
            <Tool
              name="copy"
              label={t("复制命令", "Copy command")}
              onPress={() => void copy(command()!)}
            />
          </View>
        </If>
        <If when={!!props.configure}>
          <View style={row}>
            <Button
              size="small"
              variant="secondary"
              label={t("前往配置", "Open settings")}
              onPress={() => props.configure?.()}
            />
          </View>
        </If>
      </View>
    </If>
  );
}

export function ReviewList(props: { remote: Panel; providers: string[]; selected: string; select: (url: string) => void; now: number; configure?: () => void }) {
  const { remote } = props;
  const { t } = remote;
  const pick = choices();
  const search = signal("");
  const folded = signal<Partial<Record<Filter, boolean>>>({});
  const refreshing = signal(false);
  const lists = stream<ListFrame>(remote, "reviewLists", () => ({ query: pick.query() }), frame =>
    pick.listed({ ...frame, hosts: frame.hosts.filter(host => props.providers.includes(host.forge)) }));
  const hosts = computed(() => (lists.frame()?.hosts ?? []).filter(source =>
    props.providers.includes(source.forge) && (!pick.host() || pick.host() === source.host)));
  const groups = computed(() => sections(hosts(), pick.query().order, pick.direct(), search()));
  const titles = () => ({ "review-requested": t("待我评审", "Review requested"), authored: t("我创建的", "Created by me"), involved: t("与我有关", "Involving me") });
  const link = () => pastedUrl(search());
  function selectLink() {
    if (!link()) return;
    props.select(link());
    search.set("");
  }
  async function refresh() {
    if (refreshing()) return;
    if (lists.error()) { lists.retry(); return; }
    refreshing.set(true);
    try { await remote.call("reviewRefresh"); }
    catch (reason) { remote.report(reason); }
    finally { refreshing.set(false); }
  }
  const placeholder = () => t("搜索，或粘贴变更请求链接", "Search, or paste a change request link");
  return <>
    <View style={{ ...row, gap: 4, paddingLeft: 16, paddingRight: 12, paddingTop: 14, paddingBottom: 8 }}>
      <RowLabel label={t("代码评审", "Code review")} strong />
      <Tool name="reload" label={t("刷新", "Refresh")} onPress={() => void refresh()} disabled={refreshing()} />
      <Filters choices={pick} t={t} />
    </View>
    <View style={{ marginHorizontal: 12, marginBottom: 8 }}>
      <Input testID="forge-search" {...inputLook({ style: { paddingLeft: 32 } })} accessibilityLabel={placeholder()}
        value={search()} placeholder={placeholder()} autoCapitalize="none" autoCorrect={false} onChange={({ value }) => search.set(value)}
        onKeyDown={event => {
          if (event.isComposing) return;
          if (event.key === "Enter") selectLink();
          if (event.key === "Escape") search.set("");
        }} />
      <View style={{ position: "absolute", pointerEvents: "none", top: 0, bottom: 0, left: 10, justifyContent: "center" }}>
        <Icon name="search" {...iconButtonGlyph()} />
      </View>
    </View>
    <Scroll keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 8, paddingBottom: 12, gap: 8 }}>
      <If when={!!link()}>
        <NativeButton testID="forge-open-link" onPress={selectLink} {...buttonLook("secondary")}>
          <Text style={{ ...buttonLabel("secondary"), numberOfLines: 1 }}>{t("打开 ", "Open ") + link()}</Text>
        </NativeButton>
      </If>
      <If when={!!lists.error()}>
        <Text style={dialogText()}>{t("列表连接已中断", "The list connection ended")}</Text>
        <Button size="small" variant="secondary" label={t("重试", "Retry")} onPress={lists.retry} />
      </If>
      <If when={!lists.frame() && !lists.error()}><Text style={dialogText()}>{t("正在读取列表", "Reading the lists")}</Text></If>
      <If when={!!lists.frame() && !groups().length && !lists.error()}>
        <View style={{ padding: 16, gap: 4 }}>
          <Text style={toastTitle()}>{t("没有能列出变更请求的代码托管平台", "No code host lists change requests")}</Text>
          <Text style={dialogText()}>{t("启用 GitHub 或 GitLab 组件后，这里会列出请你评审、你创建和与你有关的变更请求。", "Enable the GitHub or GitLab component to list the change requests that ask for your review, that you created, and that involve you.")}</Text>
        </View>
      </If>
      <Each of={groups().filter(group => group.pending || group.available)} key={group => group.filter}>{group => (
        <View>
          <NativeButton testID={"forge-group-" + group().filter} onPress={() => folded.update(old => ({ ...old, [group().filter]: !old[group().filter] }))}
            {...disclosureTriggerLook({ first: true, style: { minHeight: 32, marginHorizontal: 0, gap: 6 } })}>
            <DisclosureChevron open={!folded()[group().filter]} />
            <Text style={toastTitle()}>{titles()[group().filter]}</Text>
            <If when={group().available && !(group().pending && lists.frame()?.reading)}><Text style={menuItemNote()}>{String(group().total)}</Text></If>
          </NativeButton>
          <If when={!folded()[group().filter]}>
            <Each of={group().rows} key={item => item.url}>{item => (
              <Item t={t} filter={group().filter} item={item()} compact={pick.compact()}
                selected={item().url === props.selected} select={props.select} now={props.now} order={pick.query().order} />
            )}</Each>
            <If when={group().available && !(group().pending && lists.frame()?.reading) && !group().rows.length}>
              <Text style={{ ...dialogText(), marginLeft: 26, marginVertical: 4 }}>{search().trim() ? t("没有匹配的变更请求", "No matching change requests") : t("没有变更请求", "No change requests")}</Text>
            </If>
            <If when={group().omitted > 0 && !search().trim()}>
              <Text style={{ ...dialogText(), marginLeft: 26 }}>{t(`还有 ${group().omitted} 个未列出`, `${group().omitted} more not listed`)}</Text>
            </If>
          </If>
        </View>
      )}</Each>
      <Each of={hosts()} key={source => source.host}>{source => <Failure host={source()} remote={remote} configure={props.configure} />}</Each>
    </Scroll>
  </>;
}
