import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, Tab, Tabs } from "nsh/base";
import type { AppPluginAdapter, SidebarPluginPageProps } from "../../../../client/inject/app-types";
import { getActiveAppPlugins } from "../../../../client/inject/app";
import { Actions, Note, SettingsRow } from "../../../../client/app/pages/layout";
import {
  LibraryCard,
  libraryCardButton,
  libraryColumn,
  LibraryScroll,
  LibrarySearch,
  LibrarySection,
  libraryExpansion,
} from "../../../../client/app/pages/library-layout";
import {
  Badge,
  Button,
  Card,
  dialogText,
  dialogTitle,
  Segmented,
  TabTitle,
  toastText,
  toastTitle,
  underlineTabsLook,
} from "../../../../client/components/gallery-ui";
import { Flag } from "../../../../client/app/features/providers/controls";
import {
  categories,
  labels,
  memoryController,
  statuses,
  type Category,
  type Memory,
} from "../controller";
import { DataDialog, day, Details, Editor, Failure, JobStatus, ScopePicker } from "./dialogs";
import { MemorySettings } from "./settings";
import { memoryMeta } from "../meta";

export const memoryApp: AppPluginAdapter = {
  builtin: true,
  meta: memoryMeta,
  mountPoints: ["app.sidebar", "app.settings"],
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

type TabId = "overview" | Category;
type Section = { id: string; title: string; items: Memory[] };
export function MemoryPage(p: SidebarPluginPageProps) {
  const c = memoryController(p.store, p.selection?.());
  const { t } = c;
  const names = () => labels(t);
  const title = () => t("记忆", "Memory");
  const tab = signal<TabId>("overview");
  const filter = signal("manual");
  const grid = signal(false);
  const dialog = signal<"detail" | "edit" | "analysis" | undefined>(undefined);
  const item = signal<Memory | undefined>(undefined);
  const strip = underlineTabsLook();
  const width = signal(0);
  const collapsed = libraryExpansion();
  const team = () => ["bot", "room"].includes(c.selected()?.kind ?? "");
  const writable = () => !!c.data() && !c.selected()?.readOnly;
  const close = () => {
    dialog.set(undefined);
    item.set(undefined);
    c.error.set("");
  };
  let adapters = getActiveAppPlugins(p.store, "app.settings")
    .map((plugin) => plugin.meta.id)
    .join();
  effect(() => {
    const next = getActiveAppPlugins(p.store, "app.settings")
      .map((plugin) => plugin.meta.id)
      .join();
    if (next === adapters) return;
    adapters = next;
    close();
    c.data.set(undefined);
    c.job.set(null);
    c.query.set("");
    c.scopes.set([]);
    void c.run("scopes");
  });
  const pending = computed(() => c.rows().filter((row) => row.state === "pending").length);
  const sections = computed<Section[]>(() => {
    const rows = c.results();
    const current = tab();
    if (current === "context")
      return statuses
        .map((status) => ({
          id: status,
          title: names()[status],
          items: rows.filter((row) => row.kind === "context" && row.status === status),
        }))
        .filter((group) => group.items.length);
    if (current === "activity" && !grid()) {
      const dates = new Map<string, Memory[]>();
      for (const row of rows)
        if (row.kind === current) {
          const id = day(row.date);
          if (!dates.has(id)) dates.set(id, []);
          dates.get(id)!.push(row);
        }
      return [...dates]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([id, items]) => ({ id, title: id, items }));
    }
    const types = current === "overview" ? categories : [current];
    return types
      .map((kind) => ({
        id: kind,
        title: names()[kind],
        items: rows.filter((row) => {
          if (row.kind !== kind) return false;
          if (current !== "rule") return true;
          if (filter() === "pending") return row.state === "pending";
          return row.state !== "pending" && row.origin === filter();
        }),
      }))
      .filter((group) => group.items.length);
  });
  const profile = computed(() =>
    c.rows().filter((row) => ["identity", "preference"].includes(row.kind) && !row.remote?.expired),
  );
  const roles = computed(() => [
    ...new Set(
      profile()
        .filter((row) => row.kind === "identity")
        .flatMap((row) => [row.title, ...row.tags])
        .filter(Boolean),
    ),
  ]);
  function show(row: Memory) {
    item.set(row);
    dialog.set("detail");
  }
  function renderRow(row: () => Memory) {
    const headline = () => row().title || row().text;
    return (
      <LibraryCard id={"memory-card-" + row().id}>
        <NativeButton
          {...libraryCardButton()}
          testID={"memory-open-" + row().id}
          accessibilityLabel={headline()}
          onPress={() => show(row())}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
            <Text style={{ ...toastTitle(), numberOfLines: 2 }}>{headline()}</Text>
            <If when={!!row().title}>
              <Text style={{ ...toastText(), numberOfLines: 3 }}>{row().text}</Text>
            </If>
            <Actions>
              <Note text={day(row().date)} />
              <If when={row().kind === "rule"}>
                <Badge
                  tone={
                    row().state === "pending"
                      ? "warn"
                      : row().state === "enabled"
                        ? "up"
                        : "neutral"
                  }
                  label={
                    row().state === "pending"
                      ? t("待审核", "Pending")
                      : row().state === "enabled"
                        ? t("已启用", "Enabled")
                        : t("已停用", "Disabled")
                  }
                />
                <If when={row().sources.some((source) => source.correction)}>
                  <Note
                    text={
                      row().sources.filter((source) => source.correction).length +
                      t(" 次纠正", " corrections")
                    }
                  />
                </If>
              </If>
              <If when={row().remote?.expired}>
                <Badge tone="warn" label={t("已过期", "Expired")} />
              </If>
              <Each of={row().tags.slice(0, 3)}>{(tag) => <Badge label={tag()} />}</Each>
            </Actions>
          </View>
        </NativeButton>
        <If when={row().state === "pending" && writable()}>
          <Actions>
            <Button
              size="small"
              variant="ghost"
              label={t("忽略", "Ignore")}
              disabled={c.busy()}
              onPress={() => void c.run("ignore", { id: row().id, version: row().version })}
            />
            <Button
              size="small"
              label={t("采纳规则", "Accept rule")}
              disabled={c.busy()}
              onPress={() =>
                void c.run("state", { id: row().id, version: row().version, value: "enabled" })
              }
            />
          </Actions>
        </If>
      </LibraryCard>
    );
  }
  function Commands() {
    return (
      <Actions end>
        <Button
          size="small"
          variant="secondary"
          testID="memory-analyze"
          icon="spark"
          disabled={!writable() || c.busy()}
          label={t("分析记忆", "Analyze memory")}
          onPress={() => dialog.set("analysis")}
        />
        <Button
          size="small"
          icon="plus"
          testID="memory-add"
          disabled={!writable() || c.busy()}
          label={t("添加", "Add")}
          onPress={() => dialog.set("edit")}
        />
      </Actions>
    );
  }
  return (
    <View class="bg-background" style={{ flex: 1, minHeight: 0, paddingTop: p.compact ? 10 : 20 }}>
      <View style={{ paddingHorizontal: p.compact ? 16 : 32 }}>
        <View style={{ ...libraryColumn, gap: 10 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <Text style={dialogTitle()}>{title()}</Text>
            <ScopePicker c={c} />
          </View>
          <View>
            <View style={strip.rule} />
            <Scroll horizontal scrollbar={false} style={{ flexGrow: 0 }}>
              <Tabs
                accessibilityLabel={title()}
                style={strip.style}
                indicatorStyle={strip.indicatorStyle}
              >
                <Each of={["overview", ...categories] as TabId[]} key={(id) => id}>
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
        </View>
      </View>
      <LibraryScroll id="memory-page" compact={p.compact} resize={width.set}>
        <LibrarySearch
          id="memory-search"
          hint={t("搜索记忆…", "Search memories…")}
          value={c.query()}
          clear={t("清空", "Clear")}
          change={c.query.set}
          focus={() => {}}
        >
          <If when={width() >= 432}>
            <Commands />
          </If>
        </LibrarySearch>
        <If when={width() < 432}>
          <Commands />
        </If>
        <If when={!dialog()}>
          <Failure c={c} retry />
        </If>
        <If when={c.busy() && !c.data()}>
          <Note text={t("加载中…", "Loading…")} />
        </If>
        <If when={c.data()}>
          <If when={c.job()?.state === "running" || c.job()?.state === "failed"}>
            <JobStatus c={c} />
          </If>
          <If when={team()}>
            <Card flush>
              <SettingsRow
                inline
                first
                label={t("共享个人记忆", "Share personal memory")}
                detail={t(
                  "仅授权当前对象在对话中回忆个人记忆。",
                  "Allow this chat to recall personal memories.",
                )}
              >
                <Flag
                  hideLabel
                  label={t("共享个人记忆", "Share personal memory")}
                  value={!!c.data()?.share}
                  disabled={!writable() || c.busy()}
                  change={(value) => void c.run("share", { value })}
                />
              </SettingsRow>
            </Card>
          </If>
          <If when={tab() === "overview" && !c.query() && profile().length > 0}>
            <Card title={t("用户画像", "Profile")}>
              <View style={{ gap: 8 }}>
                <If when={roles().length}>
                  <Actions>
                    <Each of={roles()}>{(tag) => <Badge tone="accent" label={tag()} />}</Each>
                  </Actions>
                </If>
                <Text style={dialogText()}>
                  {profile()
                    .slice(0, 6)
                    .map((row) => row.text)
                    .join("\n")}
                </Text>
              </View>
            </Card>
          </If>
          <If when={tab() === "rule"}>
            <Scroll horizontal scrollbar={false} style={{ flexGrow: 0 }}>
              <Segmented
                size="small"
                value={filter()}
                onChange={filter.set}
                options={[
                  { value: "manual", label: t("我的规则", "My rules") },
                  { value: "ai", label: t("AI 学到的", "AI learned") },
                  {
                    value: "pending",
                    label: t("待审核", "Pending"),
                    count: pending() || undefined,
                  },
                ]}
              />
            </Scroll>
          </If>
          <If when={tab() === "activity"}>
            <Actions>
              <Segmented
                size="small"
                options={[
                  { value: "timeline", label: t("时间线", "Timeline") },
                  { value: "grid", label: t("网格", "Grid") },
                ]}
                value={grid() ? "grid" : "timeline"}
                onChange={(value) => grid.set(value === "grid")}
              />
            </Actions>
          </If>
          <If when={!sections().length}>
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
          <Each of={sections()} key={(section) => section.id}>
            {(section) => {
              const hidden = () => tab() === "context" && collapsed.active(section().id);
              return (
                <LibrarySection
                  id={"memory-" + section().id}
                  title={section().title}
                  t={t}
                  actions={
                    <If when={tab() === "context"}>
                      <Button
                        size="small"
                        variant="ghost"
                        label={hidden() ? t("展开", "Expand") : t("收起", "Collapse")}
                        icon={hidden() ? "chevron" : "chevron-down"}
                        onPress={() => collapsed.toggle(section().id)}
                      />
                    </If>
                  }
                  items={hidden() ? [] : section().items}
                  itemKey={(row) => row.id}
                  single={width() < 660 || tab() === "rule" || (tab() === "activity" && !grid())}
                  render={renderRow}
                />
              );
            }}
          </Each>
        </If>
      </LibraryScroll>
      <If when={dialog() === "analysis"}>
        <DataDialog c={c} clear={false} close={close} />
      </If>
      <If when={dialog() === "edit"}>
        <Editor
          c={c}
          item={item()}
          kind={tab() === "overview" ? "preference" : (tab() as Category)}
          close={close}
        />
      </If>
      <If when={dialog() === "detail" ? item() : undefined}>
        {(row) => (
          <Details
            c={c}
            item={row()}
            close={close}
            edit={() => dialog.set("edit")}
            openSession={p.openSession}
            startChat={p.startChat}
          />
        )}
      </If>
    </View>
  );
}
