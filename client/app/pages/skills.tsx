import {
  Clipboard,
  computed,
  effect,
  keymap,
  openUrl,
  platform,
  signal,
  Text,
  View,
  type JSX,
} from "nsh";
import { Button as NativeButton, Checkbox, Menu, Switch, Tab, Tabs } from "nsh/base";
import {
  Button,
  CheckboxMark,
  checkboxLook,
  colors,
  Icon,
  type IconName,
  iconButtonGlyph,
  menuPopup,
  segmentedLook,
  Spinner,
  switchLook,
  toastText,
  toastTitle,
} from "../../components/gallery-ui";
import {
  LibraryCard,
  libraryCardButton,
  libraryExpansion,
  LibrarySection,
  LibraryIcon,
  LibrarySearch,
} from "./library-layout";
import type { InstalledSkill, MarketSkill } from "../../shared/contracts/rpc";
import { createSkills, skillsScope, type SkillsTab } from "../../shared/skills";
import { Action, Separator, Tool } from "../features/sessions/controls";
import { createFilePicker, FilePickerDialog, storePickerSource } from "../ui/file-picker";
import { showAppNotice } from "../ui/notice-toast";
import { Note, type PageProps, translator } from "./layout";
import { SkillDialog, type SkillPanel } from "./skill-dialog";

type ContentProps = Pick<PageProps, "store"> & {
  single: boolean;
  narrow: boolean;
  startChat?: (prompt: string) => void;
};

function skillIcon(item: InstalledSkill | MarketSkill): IconName {
  const text = item.name + " " + item.description;
  if (/review|pull request|diff|审查/i.test(text)) return "review-files";
  if (/git|branch|commit|提交/i.test(text)) return "merge";
  if (/test|check|测试/i.test(text)) return "check-circle";
  if (/security|auth|audit|安全/i.test(text)) return "lock";
  if (/sql|database|数据库/i.test(text)) return "storage";
  if (/shell|terminal|终端/i.test(text)) return "terminal";
  if (/design|theme|css|设计/i.test(text)) return "styles";
  if (/doc|guide|write|note|文档/i.test(text)) return "document";
  if (/code|rust|python|代码/i.test(text)) return "code";
  return "spark";
}

export function SkillsContent(p: ContentProps) {
  return (
    <Each of={[skillsScope(p.store)]} key={(key) => key}>
      {() => <SkillsPage {...p} />}
    </Each>
  );
}

function SkillRow(p: {
  id: string;
  icon: IconName;
  title: string;
  description: string;
  open: () => void;
  children: JSX.Element;
}) {
  return (
    <LibraryCard id={p.id + "-card"}>
      <NativeButton
        testID={p.id}
        accessibilityLabel={p.title}
        onPress={p.open}
        {...libraryCardButton()}
        hoverStyle={{}}
      >
        <LibraryIcon>
          <Icon name={p.icon} size={19} tint={iconButtonGlyph({ on: true }).tint} />
        </LibraryIcon>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ ...toastTitle(), numberOfLines: 1 }}>{p.title}</Text>
          <If when={p.description}>
            <Text style={{ ...toastText(), numberOfLines: 1 }}>{p.description}</Text>
          </If>
        </View>
      </NativeButton>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto" }}>
        {p.children}
      </View>
    </LibraryCard>
  );
}

function SkillsPage(p: ContentProps) {
  const t = translator(p.store);
  const s = createSkills(p.store);
  const segments = segmentedLook();
  const panel = signal<SkillPanel | null>(null);
  const focused = signal(false);
  const picker = createFilePicker(t);
  const expansion = libraryExpansion();
  const selecting = signal(false);
  const selected = signal<string[]>([]);
  const confirmRemove = signal(false);
  const skillKey = (item: InstalledSkill) => JSON.stringify([item.name, item.path]);
  const manageable = computed(() =>
    s.rows().filter((item) => s.canToggle(item) || item.manageable),
  );
  const selection = computed(() =>
    manageable().filter((item) => selected().includes(skillKey(item))),
  );
  const canRemove = () => selection().length > 0 && selection().every((item) => item.manageable);
  const canToggle = () => selection().length > 0 && selection().every(s.canToggle);
  const canSelect = () => s.local && s.tab() === "installed" && manageable().length > 0;
  const choose = (names: string[]) => {
    confirmRemove.set(false);
    selected.set(names);
  };
  const toggleSelection = (item: InstalledSkill) => {
    if (s.busy() || !manageable().includes(item)) return;
    const key = skillKey(item);
    choose(
      selected().includes(key) ? selected().filter((entry) => entry !== key) : [...selected(), key],
    );
  };
  const endSelection = () => {
    choose([]);
    selecting.set(false);
  };
  async function bulk(action: "enable" | "disable" | "remove") {
    if (s.busy() || !(action === "remove" ? canRemove() : canToggle())) return;
    if (action === "remove" && !confirmRemove()) {
      confirmRemove.set(true);
      return;
    }
    const failed = await s.bulk(selection(), action);
    if (!s.current()) return;
    if (failed.length) choose(failed.map(skillKey));
    else endSelection();
  }
  const sections = computed(() =>
    [
      { id: "personal", title: t("个人", "Personal"), rows: s.personal() },
      { id: "system", title: t("系统", "System"), rows: s.system() },
    ].filter((section) => section.rows.length || (section.id === "system" && s.systemError())),
  );
  const choices: SkillsTab[] = s.local ? ["installed", "repositories", "market"] : ["installed"];
  const label = (id: SkillsTab) =>
    ({
      installed: t("已安装", "Installed"),
      repositories: t("仓库", "Repositories"),
      market: t("市场", "Market"),
    })[id];
  const hint = () =>
    ({
      installed: t("搜索技能名称或描述", "Search skill names or descriptions"),
      repositories: t("搜索仓库或技能", "Search repositories or skills"),
      market: t("搜索技能市场…", "Search skill market…"),
    })[s.tab()];
  const open = (item: SkillPanel | null) => {
    s.actionError.set("");
    panel.set(item);
  };
  const more = (id: string) => (
    <Tool
      testID={"skill-menu-" + id}
      name="more-vertical"
      label={t("更多操作", "More actions")}
      disabled={!!s.busy()}
    />
  );
  const copy = (text: string) =>
    void Clipboard.writeText(text).then(
      () => showAppNotice(t("已复制", "Copied"), "", "success"),
      () => showAppNotice(t("复制失败", "Copy failed"), "", "error"),
    );
  const visit = async (url: string) => {
    if (
      !(await openUrl(url).then(
        (res) => res.opened,
        () => false,
      ))
    ) {
      showAppNotice(
        t("无法打开链接，请复制地址", "Could not open link. Copy the address instead."),
        "",
        "error",
      );
    }
  };
  const importSkill = async () => {
    const [path] = await picker
      .pick({
        ...storePickerSource(p.store, undefined, s.current),
        title: t("选择包含 SKILL.md 的文件夹", "Choose a folder containing SKILL.md"),
        mode: "directory",
      })
      .catch(() => {
        if (s.current()) s.actionError.set(t("无法选择文件夹", "Cannot choose a folder"));
        return [];
      });
    if (path && (await s.importFolder(path)))
      showAppNotice(t("技能已安装", "Skill installed"), "", "success");
  };
  effect(() => {
    if (!focused() || !s.search() || panel()) return;
    return keymap.bind("escape", () => s.changeSearch(""), { when: "always", overFocused: true });
  });
  const installedRow = (item: () => InstalledSkill) => {
    const skill = () => item().name;
    const selectable = () => selecting() && (s.canToggle(item()) || item().manageable);
    const checked = () => selected().includes(skillKey(item()));
    const detail = () => open({ kind: "detail", item: item() });
    return (
      <SkillRow
        id={"skill-" + skill()}
        title={skill()}
        description={item().description || item().whenToUse || ""}
        icon={skillIcon(item())}
        open={() => (selectable() ? toggleSelection(item()) : detail())}
      >
        <If
          when={selectable()}
          else={
            <>
              <If when={s.canToggle(item())}>
                <Switch
                  testID={"skill-enabled-" + skill()}
                  accessibilityLabel={t("启用 ", "Enable ") + skill()}
                  {...switchLook(() => item().enabled)}
                  checked={item().enabled}
                  disabled={!!s.busy()}
                  onChange={({ checked }) => void s.toggle(item(), checked)}
                />
              </If>
              <Menu
                align="end"
                margin={8}
                offset={4}
                {...menuPopup({ minWidth: 160 })}
                trigger={more(skill())}
              >
                <Action label={t("查看详情", "View details")} onSelect={detail} />
                <If when={item().path}>
                  <Action label={t("复制路径", "Copy path")} onSelect={() => copy(item().path!)} />
                </If>
                <If when={s.local && item().manageable}>
                  <Separator />
                  <Action
                    label={t("卸载", "Uninstall")}
                    danger
                    onSelect={() => open({ kind: "uninstall", item: item() })}
                  />
                </If>
              </Menu>
            </>
          }
        >
          <Checkbox
            testID={"skill-select-" + skill()}
            accessibilityLabel={skill()}
            disabled={!!s.busy()}
            checked={checked()}
            {...checkboxLook()}
            indicator={<CheckboxMark mark={checked() ? "check" : null} />}
            onChange={() => toggleSelection(item())}
          />
        </If>
      </SkillRow>
    );
  };
  const marketRow = (item: () => MarketSkill) => {
    const detail = () => open({ kind: "market", item: item() });
    const installed = () => s.isInstalled(item());
    const install = async () => {
      const skill = item();
      if (await s.install(skill))
        showAppNotice(t("技能已安装", "Skill installed"), skill.name, "success");
    };
    return (
      <SkillRow
        id={"market-skill-" + item().id}
        icon={skillIcon(item())}
        title={item().name}
        description={item().description || item().source}
        open={detail}
      >
        <Button
          testID={"skill-install-" + item().id}
          size="small"
          variant="secondary"
          icon={installed() ? "check" : "download"}
          label={installed() ? t("已安装", "Installed") : t("安装到用户", "Install to user")}
          busy={s.busy() === item().id}
          disabled={installed() || !!s.busy()}
          onPress={() => void install()}
        />
        <Menu
          align="end"
          margin={8}
          offset={4}
          {...menuPopup({ minWidth: 160 })}
          trigger={more(item().id)}
        >
          <Action label={t("查看详情", "View details")} onSelect={detail} />
          <If when={/^https:\/\//i.test(item().url)}>
            <Action label={t("查看来源", "View source")} onSelect={() => void visit(item().url)} />
            <Action label={t("复制链接", "Copy link")} onSelect={() => copy(item().url)} />
          </If>
        </Menu>
      </SkillRow>
    );
  };

  const empty = () =>
    s.search().trim()
      ? t("没有匹配的结果", "No matching results")
      : {
          installed: t("暂无已安装技能", "No installed skills"),
          repositories: t("暂无已导入的仓库", "No imported repositories"),
          market: t("暂无市场技能，请检查市场源", "No skills available. Check market sources."),
        }[s.tab()];
  const hasRows = () =>
    (s.tab() === "market" ? s.markets() : s.tab() === "installed" ? sections() : s.repositories())
      .length > 0;
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View
          style={{ width: platform.desktop ? undefined : s.local ? 288 : 100, maxWidth: "100%" }}
        >
          <Tabs
            class={segments.class}
            style={segments.style}
            indicatorClass={segments.indicatorClass}
            indicatorStyle={segments.indicatorStyle}
            accessibilityLabel={t("技能", "Skills")}
          >
            <Each of={choices}>
              {(id) => {
                const active = () => s.tab() === id();
                return (
                  <Tab
                    testID={"skills-tab-" + id()}
                    selected={active()}
                    {...segments.segment({ selected: active })}
                    onPress={() => {
                      if (s.busy()) return;
                      endSelection();
                      s.select(id());
                    }}
                  >
                    <Text {...segments.label(active)}>{label(id())}</Text>
                  </Tab>
                );
              }}
            </Each>
          </Tabs>
        </View>
        <If when={s.local && s.tab() !== "market"}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", maxWidth: "100%", alignItems: "center", justifyContent: "flex-end", gap: 8, marginLeft: "auto" }}>
            <Button
              testID="skills-repository"
              variant="secondary"
              label={t("导入仓库", "Import repository")}
              disabled={!!s.busy()}
              onPress={() => open({ kind: "repository" })}
            />
            <If when={s.tab() === "installed" && !!p.startChat}>
              <Button
                testID="skills-create"
                icon="plus"
                label={t("新建技能", "New skill")}
                disabled={!!s.busy()}
                onPress={() => p.startChat?.("/skill-creator ")}
              />
            </If>
          </View>
        </If>
        <If when={s.tab() === "market"}>
          <Button
            testID="skills-sources"
            variant="secondary"
            icon="globe"
            accessibilityLabel={t("市场源", "Market sources")}
            label={p.narrow ? t("市场源", "Sources") : t("市场源", "Market sources")}
            disabled={!!s.busy()}
            onPress={() => open({ kind: "sources" })}
          />
        </If>
      </View>
      <LibrarySearch
        id="skills-search"
        value={s.search()}
        hint={hint()}
        clear={t("清空搜索", "Clear search")}
        focus={focused.set}
        change={(value) => {
          endSelection();
          s.changeSearch(value);
        }}
        submit={() => {
          if (s.tab() === "market") void s.refresh();
        }}
      >
        <Tool
          name="reload"
          testID="skills-refresh"
          label={t("刷新列表", "Refresh list")}
          disabled={!!s.busy() || s.loading()}
          onPress={() => {
            endSelection();
            void s.refresh();
          }}
        />
        <If when={s.tab() === "installed" && s.local}>
          <Tool
            name="folder-open"
            testID="skills-import"
            label={t("从文件夹安装", "Install from folder")}
            disabled={!!s.busy()}
            onPress={() => void importSkill()}
          />
        </If>
      </LibrarySearch>
      <If when={selecting()}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <Button
            size="small"
            variant="ghost"
            testID="skills-select-all"
            disabled={!!s.busy()}
            label={
              selection().length === manageable().length
                ? t("取消全选", "Clear selection")
                : t("全选", "Select all")
            }
            onPress={() =>
              choose(selection().length === manageable().length ? [] : manageable().map(skillKey))
            }
          />
          <Note text={t("已选 " + selection().length + " 项", selection().length + " selected")} />
          <Button
            size="small"
            variant="secondary"
            testID="skills-bulk-enable"
            disabled={!canToggle() || !!s.busy()}
            label={t("启用", "Enable")}
            onPress={() => void bulk("enable")}
          />
          <Button
            size="small"
            variant="secondary"
            testID="skills-bulk-disable"
            disabled={!canToggle() || !!s.busy()}
            label={t("停用", "Disable")}
            onPress={() => void bulk("disable")}
          />
          <Button
            size="small"
            variant="danger"
            testID="skills-bulk-remove"
            disabled={!canRemove() || !!s.busy()}
            label={confirmRemove() ? t("确认卸载", "Confirm uninstall") : t("卸载", "Uninstall")}
            onPress={() => void bulk("remove")}
          />
          <Button
            size="small"
            variant="ghost"
            disabled={!!s.busy()}
            label={t("取消", "Cancel")}
            onPress={endSelection}
          />
        </View>
      </If>
      <If when={!panel() && s.actionError()}>
        <Note text={s.actionError()} error />
      </If>
      <If when={s.loading()}>
        <View style={{ padding: 24, alignItems: "center" }}>
          <Spinner size={18} tint={colors.muted} />
        </View>
      </If>
      <If when={s.error()}>
        <View style={{ gap: 8, alignItems: "center" }}>
          <Note text={s.error()} error />
          <Button
            testID="skills-retry"
            label={t("重试", "Retry")}
            variant="secondary"
            onPress={() => void s.refresh()}
          />
        </View>
      </If>
      <If when={!s.loading() && !s.error()}>
        <If when={hasRows()} else={<Note text={empty()} />}>
          <If when={s.tab() === "installed"}>
            <Each of={sections()} key={(section) => section.id}>
              {(section) => (
                <LibrarySection
                  id={"skills-expand-" + section().id}
                  title={section().title}
                  t={t}
                  expansion={expansion}
                  showAll={!!s.search().trim() || selecting()}
                  description={section().id === "system" ? s.systemError() : undefined}
                  actions={
                    <>
                      <If when={section().id === "system" && s.systemError()}>
                        <Button
                          testID="skills-retry-system"
                          variant="secondary"
                          size="small"
                          label={t("重试", "Retry")}
                          busy={s.systemLoading()}
                          disabled={!!s.busy()}
                          onPress={() => void s.retrySystem()}
                        />
                      </If>
                      <If when={section().id === "personal" && canSelect() && !selecting()}>
                        <Button
                          testID="skills-select"
                          variant="ghost"
                          size="small"
                          label={t("选择", "Select")}
                          disabled={!!s.busy()}
                          onPress={() => selecting.set(true)}
                        />
                      </If>
                    </>
                  }
                  items={section().rows}
                  single={p.single}
                  itemKey={skillKey}
                  render={installedRow}
                />
              )}
            </Each>
          </If>
          <If when={s.tab() === "repositories"}>
            <Each of={s.repositories()} key={(repo) => repo.url}>
              {(repo) => (
                <LibrarySection
                  id={"skills-expand-repo-" + repo().url}
                  title={repo().title}
                  actions={
                    <>
                      <If when={repo().url.toLowerCase().startsWith("https://github.com/")}>
                        <Tool
                          testID={"skill-repository-open-" + repo().url}
                          name="external"
                          label={t("在 GitHub 查看仓库", "View repository on GitHub")}
                          onPress={() => void visit(repo().url)}
                        />
                      </If>
                      <Tool
                        testID={"skill-repository-remove-" + repo().url}
                        name="trash"
                        label={t("删除仓库", "Remove repository")}
                        disabled={!!s.busy()}
                        onPress={() =>
                          open({ kind: "removeRepository", url: repo().url, names: repo().names })
                        }
                      />
                    </>
                  }
                  t={t}
                  expansion={expansion}
                  showAll={!!s.search().trim()}
                  items={repo().rows}
                  single={p.single}
                  itemKey={skillKey}
                  render={installedRow}
                />
              )}
            </Each>
          </If>
          <If when={s.tab() === "market"}>
            <Each of={s.markets()} key={(section) => section.id}>
              {(section) => {
                const next = () => s.next(section().id);
                return (
                  <LibrarySection
                    id={"skills-market-" + section().id}
                    title={section().title}
                    t={t}
                    items={section().rows}
                    single={p.single}
                    itemKey={(skill) => skill.id}
                    render={marketRow}
                    footer={
                      <If when={next().hasMore || next().loading || next().error}>
                        <View style={{ alignItems: "flex-start", gap: 6 }}>
                          <If when={next().error}>
                            <Note text={next().error} error />
                          </If>
                          <Button
                            testID={"skills-more-market-" + section().id}
                            size="small"
                            variant="ghost"
                            busy={next().loading}
                            disabled={next().loading || !!s.busy()}
                            label={
                              next().loading
                                ? t("正在加载…", "Loading…")
                                : next().error
                                  ? t("重试", "Retry")
                                  : t("加载更多", "Load more")
                            }
                            onPress={() => void s.more(section().id)}
                          />
                        </View>
                      </If>
                    }
                  />
                );
              }}
            </Each>
          </If>
        </If>
      </If>
      <Each
        of={panel() ? [panel()!] : []}
        key={(item) =>
          item.kind === "market"
            ? "market:" + item.item.id
            : item.kind === "detail"
              ? "detail:" + item.item.name
              : item.kind
        }
      >
        {(item) => (
          <SkillDialog store={p.store} state={s} panel={item()} close={() => open(null)} />
        )}
      </Each>
      <FilePickerDialog picker={picker} />
    </>
  );
}
