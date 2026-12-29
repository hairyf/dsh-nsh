import { cleanup, computed, linkedSignal, Scroll, signal, Text, View } from "nsh";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
  Tab,
  Tabs,
} from "nsh/base";
import type { AppPluginAdapter, SidebarPluginPageProps } from "../../../../client/inject/app-types";

import { Actions, Note } from "../../../../client/app/pages/layout";
import {
  libraryColumn,
  LibraryScroll,
  LibrarySearch,
} from "../../../../client/app/pages/library-layout";
import {
  Button,
  colors,
  controlSize,
  DisclosureChevron,
  disclosurePanel,
  disclosureTriggerLook,
  RowLabel,
  dialogTitle,
  Segmented,
  TabTitle,
  toastText,
  toastTitle,
  underlineTabsLook,
} from "../../../../client/components/gallery-ui";
import { Flag } from "../../../../client/app/features/providers/controls";

import { SidebarItem } from "../../../../client/app/features/sessions/sidebar-item";
import { modalEscape } from "../../../../client/components/native/modal-escape";
import { agentSections, type AgentSection } from "../../supermesh/memory";
import {
  identityTypes,
  identityLabels,
  labels,
  memoryController,
  statuses,
  type Category,
  type Memory,
  type Status,
} from "../controller";
import { ContextDossier, DataDialog, day, Editor, Failure, ScopePicker } from "./dialogs";
import { Profile } from "./profile";
import { RoleCloud } from "./role-cloud";
import { profileRows } from "./profile-graph";
import { RecordRow, icons } from "./records";
import { AnalysisResult } from "./analysis";
import { MemorySettings } from "./settings";
import { memoryMeta } from "../meta";

export const memoryApp: AppPluginAdapter = {
  builtin: true,
  meta: memoryMeta,
  mountPoints: ["app.sidebar", "app.settings", "app.session.message"],
  sessionMessage: AnalysisResult,
  sidebarItem: (t) => ({
    id: "memory",
    page: "plugin:memory",
    icon: "bulb",
    label: t("记忆", "Memory"),
    order: 100,
  }),
  sidebarPage: { page: "plugin:memory", render: MemoryPage },
  settings: (t) => [
    {
      id: "learning",
      group: "runtime",
      icon: "bulb",
      title: t("记忆与学习", "Memory and learning"),
      detail: t("自动记忆、回忆、回顾和任务学习", "Capture, recall, review and task learning"),
      keywords: "分析 历史 自进化 规则 向量 embedding memory recall review learning",
      render: MemorySettings,
    },
  ],
};

type TabId = "overview" | Category | AgentSection;
type Section = { id: string; title?: string; status?: Status; items: Memory[] };
export function MemoryPage(p: SidebarPluginPageProps) {
  const c = memoryController(p.store, p.selection?.());
  const { t } = c;
  const names = () => labels(t);

  const tab = linkedSignal<TabId>(() => {
    c.scope();
    return "overview";
  });
  const filter = linkedSignal(() => {
    c.scope();
    return "manual";
  });
  const identity = linkedSignal(() => {
    c.scope();
    return "all";
  });
  const grid = signal(false);
  const dialog = linkedSignal<"edit" | "analysis" | undefined>(() => {
    c.scope();
    return undefined;
  });
  const item = linkedSignal<Memory | undefined>(() => {
    c.scope();
    return undefined;
  });
  const width = signal(0);
  const strip = underlineTabsLook();
  const opened = linkedSignal<string[]>(() => {
    c.scope();
    return [...statuses];
  });
  const team = () => ["bot", "room"].includes(c.selected()?.kind ?? "");
  const writable = () => !!c.data() && !c.selected()?.readOnly;
  const split = () => tab() === "context" && width() >= 680;
  const tiled = () => tab() === "activity" && grid() && width() >= 640;
  const selected = linkedSignal(() => {
    c.scope();
    return "";
  });
  const close = () => {
    dialog.set(undefined);
    item.set(undefined);
    c.error.set("");
  };
  const profile = computed(() => (c.mesh() ? [] : profileRows(c.rows())));
  const summary = computed(() =>
    profile().filter(
      (row, index, all) =>
        row.kind !== "context" && all.findIndex((item) => item.kind === row.kind) === index,
    ),
  );
  const pending = computed(() => c.rows().filter((row) => row.state === "pending").length);
  const sections = computed<Section[]>(() => {
    const current = tab();
    const rows = c.results();
    if (current === "overview") {
      const searching = !!c.query().trim();
      const recent = searching
        ? rows
        : rows
            .filter((row) => !summary().includes(row))
            .sort((a, b) => b.updated - a.updated)
            .slice(0, 6);
      return recent.length
        ? [
            {
              id: current,
              title: searching ? undefined : t("最近记忆", "Recent memories"),
              items: recent,
            },
          ]
        : [];
    }
    if (current === "context")
      return statuses
        .map((status) => ({
          id: status,
          status,
          title: names()[status],
          items: rows.filter((row) => row.kind === "context" && row.status === status),
        }))
        .filter((group) => group.items.length);
    const items = rows.filter((row) => {
      if ((row.section ?? row.kind) !== current) return false;
      if (current === "identity")
        return identity() === "all" || (row.identityType ?? "personal") === identity();
      if (current !== "rule") return true;
      return filter() === "pending"
        ? row.state === "pending"
        : row.state !== "pending" && row.origin === filter();
    });
    if (!items.length) return [];
    if (current === "rule" || c.mesh() || tiled()) return [{ id: current, items }];
    const dates = new Map<string, Memory[]>();
    for (const row of items) {
      const date = day(row.date);
      const key = current === "identity" ? date.slice(0, 7) : date;
      if (!dates.has(key)) dates.set(key, []);
      dates.get(key)!.push(row);
    }
    return [...dates]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([id, items]) => ({ id, title: id, items }));
  });
  const currentContext = computed(() => {
    if (!split()) return [];
    const rows = sections()
      .filter((group) => opened().includes(group.id))
      .flatMap((group) => group.items);
    const row = rows.find((row) => row.id === selected()) ?? rows[0];
    return row ? [row] : [];
  });

  const expanded = linkedSignal(() => {
    tab();
    c.scope();
    c.query();
    return false;
  });
  modalEscape(expanded, () => expanded.set(false));
  const tabs = () =>
    [
      "overview",
      ...(c.mesh() ? agentSections : ["identity", "preference", "context", "activity", "rule"]),
    ] as TabId[];
  const home = () => tab() === "overview";
  const title = () => (home() ? t("记忆", "Memory") : names()[tab()]);
  const useSidebar = () => !!p.bindSidebar && !p.compact;
  const searchLabel = () =>
    home() ? t("搜索全部记忆", "Search all memories") : t("搜索", "Search ") + title();
  const saved = (kind: Category, section: AgentSection) => {
    const destination = c.mesh() ? section : kind;
    const row = c
      .rows()
      .filter((row) => (row.section ?? row.kind) === destination)
      .sort((a, b) => b.updated - a.updated)[0];
    if (kind === "rule" && !c.mesh())
      filter.set(row?.state === "pending" ? "pending" : row?.origin === "ai" ? "ai" : "manual");
    if (kind === "identity") identity.set("all");
    if (kind === "context" && row) {
      opened.set([...statuses]);
      selected.set(row.id);
    }
    expanded.set(false);
    c.query.set("");
    tab.set(destination);
  };
  const edit = (row?: Memory) => {
    item.set(row);
    dialog.set("edit");
  };
  function Navigation(nav: { rail: boolean; back: () => void }) {
    return (
      <View
        class="w-full flex-1 bg-sidebar"
        style={{
          paddingTop: 4,
          paddingHorizontal: nav.rail ? 0 : 10,
          gap: 12,
          alignItems: nav.rail ? "center" : "stretch",
        }}
      >
        <SidebarItem
          testID="memory-back"
          rail={nav.rail}
          icon="back"
          label={t("返回应用", "Back to app")}
          press={nav.back}
        />
        <If when={!nav.rail}>
          <ScopePicker c={c} />
        </If>
        <Scroll style={{ flex: 1, alignSelf: "stretch" }}>
          <Each of={tabs()} key={(id) => id}>
            {(id) => (
              <View style={{ alignItems: nav.rail ? "center" : "stretch", marginBottom: 2 }}>
                <SidebarItem
                  testID={"memory-tab-" + id()}
                  rail={nav.rail}
                  icon={icons[id()]}
                  label={names()[id()]}
                  selected={tab() === id()}
                  press={() => tab.set(id())}
                  trailing={
                    <If when={!nav.rail && id() === "rule" && !!pending()}>
                      <Note text={String(pending())} />
                    </If>
                  }
                />
                <If when={id() === "overview" || id() === "preference" || id() === "activity"}>
                  <View
                    testID={"memory-divider-" + id()}
                    style={{
                      height: 1,
                      alignSelf: "stretch",
                      backgroundColor: colors.sidebarBorder,
                      marginTop: 10,
                      marginBottom: 8,
                      marginHorizontal: nav.rail ? 18 : 8,
                    }}
                  />
                </If>
              </View>
            )}
          </Each>
        </Scroll>
        <View style={{ paddingBottom: 10 }}>
          <SidebarItem
            rail={nav.rail}
            testID="app-nav-settings"
            icon="sliders"
            label={t("设置", "Settings")}
            press={() => p.navigate("settings")}
          />
        </View>
      </View>
    );
  }
  p.bindSidebar?.({ render: (nav) => <Navigation {...nav} /> });
  cleanup(() => p.bindSidebar?.());
  function Commands() {
    return (
      <Actions>
        <If when={!c.mesh()}>
          <Button
            size="small"
            variant="secondary"
            icon="spark"
            testID="memory-analyze"
            disabled={!writable() || c.busy()}
            label={t("分析记忆", "Analyze memory")}
            onPress={() => dialog.set("analysis")}
          />
        </If>
        <Button
          size="small"
          icon="plus"
          testID="memory-add"
          label={t("添加记忆", "Add memory")}
          disabled={!writable() || c.busy()}
          onPress={() => edit()}
        />
      </Actions>
    );
  }
  function GroupRows(props: { group: Section }) {
    return (
      <View
        style={{ flexDirection: tiled() ? "row" : "column", flexWrap: tiled() ? "wrap" : "nowrap" }}
      >
        <Each of={props.group.items} key={(row) => row.id}>
          {(row, i) => (
            <View style={{ width: tiled() ? "50%" : "100%", paddingRight: tiled() ? 16 : 0 }}>
              <RecordRow
                c={c}
                row={row()}
                compact={tab() === "context" || (home() && !c.query())}
                overview={home()}
                active={currentContext()[0]?.id === row().id}
                timeline={!home() && tab() !== "rule" && !tiled() && !c.mesh()}
                last={i() === props.group.items.length - 1}
                open={() => (split() ? selected.set(row().id) : edit(row()))}
              />
            </View>
          )}
        </Each>
      </View>
    );
  }
  function SectionsList() {
    return (
      <View
        style={{
          gap: 12,
          minWidth: 0,
          flex: split() ? undefined : 1,
          width: split() ? "32%" : undefined,
        }}
      >
        <If
          when={tab() === "context"}
          else={
            <Each of={sections()} key={(group) => group.id}>
              {(group) => (
                <View style={{ gap: 4 }}>
                  <If when={group().title}>
                    <Text style={home() ? toastTitle() : toastText()}>{group().title}</Text>
                  </If>
                  <GroupRows group={group()} />
                </View>
              )}
            </Each>
          }
        >
          <Accordion multiple value={opened()} onChange={({ value }) => opened.set(value)}>
            <Each of={sections()} key={(group) => group.id}>
              {(group) => (
                <AccordionItem value={group().id}>
                  <AccordionHeader>
                    <AccordionTrigger
                      testID={"memory-group-" + group().id}
                      {...disclosureTriggerLook({
                        first: true,
                        style: { marginHorizontal: 0, minHeight: controlSize.line },
                      })}
                    >
                      <RowLabel label={group().title!} />
                      <Note text={String(group().items.length)} />
                      <DisclosureChevron accordion />
                    </AccordionTrigger>
                  </AccordionHeader>
                  <AccordionPanel reveal accessibilityLabel={group().title}>
                    <View style={{ ...disclosurePanel(), paddingTop: 6 }}>
                      <GroupRows group={group()} />
                    </View>
                  </AccordionPanel>
                </AccordionItem>
              )}
            </Each>
          </Accordion>
        </If>
      </View>
    );
  }
  function Filters() {
    return (
      <View testID="memory-filters" style={{ flexShrink: 1, alignSelf: "center" }}>
        <If when={tab() === "rule"}>
          <Scroll horizontal scrollbar={false} style={{ flexGrow: 0, flexShrink: 1 }}>
            <Segmented
              size="field"
              value={filter()}
              onChange={filter.set}
              options={[
                { value: "manual", label: t("我的规则", "My rules") },
                { value: "ai", label: t("AI 学到的", "AI learned") },
                { value: "pending", label: t("待审核", "Pending"), count: pending() || undefined },
              ]}
            />
          </Scroll>
        </If>
        <If when={tab() === "identity"}>
          <Segmented
            size="field"
            value={identity()}
            onChange={identity.set}
            options={[
              { value: "all", label: t("全部", "All") },
              ...identityTypes.map((value) => ({ value, label: identityLabels(t)[value] })),
            ]}
          />
        </If>
        <If when={tab() === "activity" && width() >= 640}>
          <Segmented
            size="field"
            options={[
              { value: "timeline", label: t("时间线", "Timeline") },
              { value: "grid", label: t("网格", "Grid") },
            ]}
            value={grid() ? "grid" : "timeline"}
            onChange={(value) => grid.set(value === "grid")}
          />
        </If>
      </View>
    );
  }
  const filtered = () =>
    tab() === "rule" || tab() === "identity" || (tab() === "activity" && width() >= 640);
  const chart = () => home() && !c.query().trim() && !!profile().length;
  const renderer = linkedSignal(() => {
    c.scope();
    return "graph";
  });
  const identities = computed(() =>
    profile().filter((row) => row.kind === "identity" && (row.title.trim() || row.text.trim())),
  );
  const emptyCloud = () => renderer() === "cloud" && !identities().length;
  const toggle = () => expanded.set(!expanded());
  function Cloud() {
    return (
      <If
        when={renderer() === "cloud"}
        else={
          <Profile
            open={edit}
            search={(tag) => {
              expanded.set(false);
              c.query.set(tag);
            }}
            paused={!!dialog() || c.pickingScope()}
            rows={profile()}
            t={t}
            expanded={expanded()}
            toggle={toggle}
          />
        }
      >
        <RoleCloud
          rows={identities()}
          expanded={expanded()}
          toggle={toggle}
          t={t}
          paused={!!dialog() || c.pickingScope()}
        />
      </If>
    );
  }
  return (
    <View class="bg-background" style={{ flex: 1, minHeight: 0 }}>
      <If
        when={expanded() && chart() && !emptyCloud()}
        else={
          <>
            <View
              style={{ paddingTop: p.compact ? 8 : 24, paddingHorizontal: p.compact ? 16 : 32 }}
            >
              <View style={{ ...libraryColumn, gap: 10 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <Text style={dialogTitle()}>{title()}</Text>
                  <If when={!useSidebar() || p.sidebarRail}>
                    <View style={{ maxWidth: "70%", flexShrink: 1 }}>
                      <ScopePicker c={c} />
                    </View>
                  </If>
                  <If when={useSidebar()}>
                    <Commands />
                  </If>
                </View>
                <If when={!useSidebar()}>
                  <View>
                    <View style={strip.rule} />
                    <Scroll horizontal scrollbar={false} style={{ flexGrow: 0 }}>
                      <Tabs
                        accessibilityLabel={title()}
                        style={strip.style}
                        indicatorStyle={strip.indicatorStyle}
                      >
                        <Each of={tabs()} key={(id) => id}>
                          {(id) => {
                            const active = () => tab() === id();
                            return (
                              <Tab
                                testID={"memory-tab-" + id()}
                                {...strip.tab({ selected: active })}
                                selected={active()}
                                onPress={() => tab.set(id())}
                              >
                                <TabTitle underline name={names()[id()]} selected={active()} />
                              </Tab>
                            );
                          }}
                        </Each>
                      </Tabs>
                    </Scroll>
                  </View>
                </If>
              </View>
            </View>
            <LibraryScroll id="memory-page" compact={p.compact} resize={width.set}>
              <View style={{ gap: 12 }}>
                <View
                  style={{ flexDirection: "row", gap: 12, alignItems: "center", flexWrap: "wrap" }}
                >
                  <If when={filtered() && width() >= 640}>
                    <Filters />
                  </If>
                  <View style={{ flex: 1, minWidth: 140, alignSelf: "center" }}>
                    <LibrarySearch
                      id="memory-search"
                      hint={searchLabel()}
                      value={c.query()}
                      clear={t("清空", "Clear")}
                      change={c.query.set}
                      focus={() => {}}
                    >
                      {null}
                    </LibrarySearch>
                  </View>
                  <If when={!useSidebar()}>
                    <Commands />
                  </If>
                </View>
                <If when={filtered() && width() < 640}>
                  <Actions>
                    <Filters />
                  </Actions>
                </If>
                <If when={team()}>
                  <Flag
                    label={t("共享全局记忆", "Share global memory")}
                    value={!!c.data()?.share}
                    disabled={!writable() || c.busy()}
                    change={(value) => void c.run("share", { value })}
                  />
                </If>
                <If when={c.data()?.quota}>
                  {(quota) => (
                    <Note
                      text={
                        c.rows().length +
                        " / " +
                        quota().maxEntries +
                        t(" 条 · ", " memories · ") +
                        quota().totalChars +
                        " / " +
                        quota().maxTotalChars +
                        t(" 字", " characters")
                      }
                    />
                  )}
                </If>
                <If when={!dialog()}>
                  <Failure c={c} retry />
                </If>
              </View>
              <If when={c.busy() && !c.data()}>
                <Note text={t("加载中…", "Loading…")} />
              </If>
              <If when={c.data()}>
                <If when={chart()}>
                  <View style={{ gap: 6 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        gap: 8,
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                      }}
                    >
                      <Text style={toastTitle()}>{t("用户画像", "Profile")}</Text>
                      <View testID="memory-profile-mode" style={{ maxWidth: "100%" }}>
                        <Segmented
                          size="small"
                          options={[
                            { value: "graph", label: t("关系图", "Graph") },
                            { value: "cloud", label: t("词云", "Word cloud") },
                          ]}
                          value={renderer()}
                          onChange={renderer.set}
                        />
                      </View>
                    </View>
                    <If
                      when={emptyCloud()}
                      else={
                        <If when={width() > 0}>
                          <View
                            style={{
                              height:
                                renderer() === "cloud"
                                  ? 400
                                  : width() < 560
                                    ? 280
                                    : profile().length < 4
                                      ? 248
                                      : 400,
                            }}
                          >
                            <Cloud />
                          </View>
                        </If>
                      }
                    >
                      <Note
                        text={t(
                          "添加身份记忆后，可在这里查看角色词云。",
                          "Add an identity memory to see your role cloud.",
                        )}
                      />
                    </If>
                    <Each of={summary()} key={(row) => row.id}>
                      {(row) => (
                        <RecordRow
                          c={c}
                          row={row()}
                          compact
                          active={false}
                          timeline={false}
                          last
                          overview={false}
                          summary
                          open={() => edit(row())}
                        />
                      )}
                    </Each>
                  </View>
                </If>
                <If when={!sections().length && !chart()}>
                  <Note
                    text={
                      c.query()
                        ? t("没有匹配的记忆", "No matching memories")
                        : tab() === "rule"
                          ? t("暂无规则", "No rules yet")
                          : t("暂无记忆", "No memories yet")
                    }
                  />
                </If>
                <View style={{ flexDirection: "row", gap: 28 }}>
                  <SectionsList />
                  <Each
                    of={currentContext()}
                    key={(row) => row.id + ":" + row.version + ":" + c.data()?.revision}
                  >
                    {(row) => (
                      <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <Text
                            style={{ ...dialogTitle(), flex: 1, minWidth: 0, numberOfLines: 1 }}
                          >
                            {row().title || names().context}
                          </Text>
                          <Button
                            variant="secondary"
                            size="small"
                            testID="memory-edit"
                            label={writable() ? t("编辑", "Edit") : t("查看", "View")}
                            onPress={() => edit(row())}
                          />
                        </View>
                        <ContextDossier c={c} item={row()} />
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </LibraryScroll>
          </>
        }
      >
        <Cloud />
      </If>
      <If when={dialog() === "analysis"}>
        <DataDialog c={c} clear={false} close={close} openSession={p.openSession} />
      </If>
      <If when={dialog() === "edit"}>
        <Editor
          saved={saved}
          c={c}
          item={item()}
          section={c.mesh() && tab() !== "overview" ? (tab() as AgentSection) : undefined}
          kind={tab() === "overview" || c.mesh() ? "preference" : (tab() as Category)}
          close={close}
          openSession={p.openSession}
          startChat={p.startChat}
        />
      </If>
    </View>
  );
}
