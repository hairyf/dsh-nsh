import { Dialog } from "../../components/native/dialog";
import { DialogNotice } from "../ui/notice-toast";
import { computed, effect, linkedSignal, Scroll, signal, Text, untracked, View } from "nsh";
import {
  Button as NativeButton,
  DatePicker,
  Input,
  Menu,
  NumberInput,
  ResizablePanel,
  ResizablePanelGroup,
  Select,
  Tab,
  Tabs,
  TimeField,
  ToggleGroup,
} from "nsh/base";
import {
  alpha,
  backdrop,
  Button,
  CalendarItem,
  Card,
  colors,
  datePickerLook,
  DateTrigger,
  dialogCard,
  dialogText,
  dialogTitle,
  fieldLook,
  fieldText,
  handleThumb,
  Icon,
  listboxPopup,
  listboxPopupStarting,
  menuPopup,
  numberInputClasses,
  numberInputSteps,
  numberInputText,
  optionClass,
  OptionRow,
  Picker,
  radius,
  Section,
  Segmented,
  Spinner,
  splitButtonLook,
  TabTitle,
  Tip,
  timeFieldClass,
  TimeSegment,
  ToggleButton,
  underlineTabsLook,
} from "../../components/gallery-ui/index";
import type { Task, TaskHistory } from "../../shared/contracts/management";
import { taskKey, taskTitle } from "../../shared/management";
import { Action, Separator, Tool } from "../features/sessions/controls";
import { createSchedulesState, type ScheduleFilter, type SchedulesController } from "../features/sessions/schedules-state";
import { pageTop, Field, Note, type PageProps, translator } from "./layout";
import {
  COMMON_TIME_ZONES,
  draftValidationError,
  formatNextRun,
  formatTaskFrequency,
  newTaskDraft,
  targetFromDraft,
  taskDraft,
  taskNextRunAt,
  taskSessionId,
  taskStatusOf,
  timingFromDraft,
  type FrequencyPreset,
  type TaskEditorDraft,
} from "./schedule-timing";

type FrequencyChoice = FrequencyPreset | "weekdays";

interface Recommendation {
  id: string;
  title: [string, string];
  desc: [string, string];
  prompt: [string, string];
}

const RECOMMENDATIONS: Recommendation[] = [
  {
    id: "daily-standup",
    title: ["每日进度摘要", "Daily progress summary"],
    desc: ["每天上午总结最近改动与待办事项", "Summarize recent changes and todos every morning"],
    prompt: ["请总结过去 24 小时本仓库的主要改动、未完成事项以及今日建议优先处理的任务。", "Summarize the main changes in this repository over the last 24 hours, open items, and suggested priorities for today."],
  },
  {
    id: "weekly-deps",
    title: ["每周依赖与风险巡检", "Weekly dependency & risk check"],
    desc: ["每周检查依赖更新、编译警告和潜在问题", "Check dependency updates, warnings, and risks weekly"],
    prompt: ["请检查项目当前的依赖版本、构建警告与潜在安全风险，并给出一份简明报告。", "Review current dependency versions, build warnings, and potential security risks, and produce a concise report."],
  },
];

function SelectRow(p: {
  label: string;
  value: string;
  current: string;
  items: { value: string; title: string; keywords?: string[]; disabled?: boolean }[];
  searchable?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const open = signal(false);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, minHeight: 34 }}>
      <Text style={{ fontSize: 13, color: colors.text, flexShrink: 0 }}>{p.label}</Text>
      <View style={{ marginLeft: "auto", maxWidth: "100%", minWidth: 0 }}>
        <Select
          items={p.items}
          value={p.value}
          disabled={p.disabled}
          searchable={p.searchable}
          onChange={({ value }) => { if (value != null) p.onChange(value); }}
          onOpenChange={({ open: next }) => open.set(next)}
          accessibilityLabel={p.label}
          offset={4}
          margin={8}
          align="end"
          popupStyle={listboxPopup({ minWidth: 220 })}
          popupStartingStyle={listboxPopupStarting()}
          backdropStyle={backdrop()}
          itemClass={optionClass}
          trigger={<Picker title={p.current} open={open()} disabled={p.disabled} />}
          renderItem={item => <OptionRow item={item} />}
        />
      </View>
    </View>
  );
}

export function Schedules(p: PageProps & {
  state?: SchedulesController;
  openSession?: (id: string) => void;
  startChat?: (prompt?: string) => void;
}) {
  const s = p.store;
  const m = s.management;
  const t = translator(s);
  const state = p.state ?? createSchedulesState();
  m.observe(s, () => "schedules");

  const filter = state.filter;
  const search = state.search;
  const selectedId = state.selectedId;
  const manualOpen = state.manualOpen;

  const rows = computed(() => {
    const f = filter();
    const q = search().trim().toLowerCase();
    return m.tasks().filter(task => {
      if (f !== "all" && taskStatusOf(task) !== f) return false;
      if (!q) return true;
      return `${taskTitle(task)} ${task.prompt} ${task.sessionId ?? ""}`.toLowerCase().includes(q);
    });
  });

  const selectedTask = computed(() => {
    const id = selectedId();
    if (!id) return undefined;
    return m.tasks().find(task => taskKey(task) === id);
  });

  const detailOpen = computed(() => manualOpen() || !!selectedTask());
  const showRecommendations = computed(() =>
    !m.errors().schedules && !rows().length && !search().trim() && (filter() === "active" || filter() === "all"),
  );
  const endedCount = computed(() => m.tasks().filter(task => taskStatusOf(task) === "ended").length);
  const confirmClear = signal(false);
  const clearBusy = () => m.busy("schedules:clearEnded");

  const filterOptions: { value: ScheduleFilter; label: string }[] = [
    { value: "active", label: t("已开启", "Active") },
    { value: "paused", label: t("已暂停", "Paused") },
    { value: "ended", label: t("已结束", "Ended") },
    { value: "all", label: t("全部", "All") },
  ];

  const statusBadge = (task: Task) => {
    const st = taskStatusOf(task);
    if (st === "paused") return t("已暂停", "Paused");
    if (st === "ended") return t("已结束", "Ended");
    return t("进行中", "Active");
  };

  const createMenuOpen = signal(false);
  const createDisabled = () => !!m.errors().schedules;
  const createMoreLabel = () => t("更多创建方式", "More creation options");
  const createSplit = splitButtonLook("primary", { style: { borderWidth: 0, borderRadius: radius.md } });
  // Flush segments: the menu button's left border is the entire seam.
  const segment = { height: 32, margin: 0, borderRadius: 0, cursor: "pointer" } as const;
  const createHitSlop = { top: 6, bottom: 6, left: 0, right: 0 };

  const listPane = (
    <Scroll
      testID="schedules-list-pane"
      style={{ flex: 1, backgroundColor: colors.background }}
      contentStyle={{
        paddingHorizontal: p.compact ? 16 : 32,
        paddingTop: pageTop(p.compact ? 14 : 28),
        paddingBottom: 40,
        gap: 16,
      }}
    >
      <View style={{ width: "100%", maxWidth: 960, alignSelf: "center", gap: 16 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>{t("定时任务", "Schedules")}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", maxWidth: "100%", alignItems: "center", marginLeft: "auto", justifyContent: "flex-end", gap: 8 }}>
            <Button
              label={t("刷新", "Refresh")}
              variant="ghost"
              icon="reload"
              onPress={() => {
                state.closeDetail();
                void m.refresh("schedules");
              }}
            />
            <View {...createSplit.frame}>
              <NativeButton
                testID="schedules-new-button"
                accessibilityLabel={t("新建", "New")}
                disabled={createDisabled()}
                onPress={() => state.openCreate()}
                {...createSplit.segment({ disabled: createDisabled, style: { ...segment, paddingHorizontal: 12, gap: 4 } })}
                hitSlop={createHitSlop}
                disabledStyle={{ opacity: 0.5, cursor: "default" }}
              >
                <Icon name="plus" size={13} tint={colors.onAccent} />
                <Text style={{ fontSize: 13, lineHeight: 20, color: colors.onAccent }}>{t("新建", "New")}</Text>
              </NativeButton>
              <Menu align="end" margin={8} offset={4} {...menuPopup({ minWidth: 160 })}
                onOpenChange={({ open }) => createMenuOpen.set(open)}
                trigger={
                  <NativeButton testID="schedules-create-more" accessibilityLabel={createMoreLabel()} tooltip={<Tip label={createMoreLabel()} />}
                    {...createSplit.segment({ round: true, selected: createMenuOpen, style: () => ({
                      ...segment, width: 32, borderLeftWidth: 0.5, borderLeftColor: alpha(colors.onAccent, 0.3),
                    }) })}
                    hitSlop={createHitSlop}
                  >
                    <Icon name="chevron-down" size={12} tint={colors.onAccent} />
                  </NativeButton>
                }
              >
                <If when={!!p.startChat}>
                  <Action testID="schedules-create-chat" label={t("通过对话创建", "Create in chat")} onSelect={() => p.startChat?.()} />
                </If>
                <Action testID="schedules-create-manual" label={t("手动创建", "Create manually")} onSelect={() => state.openCreate()} />
              </Menu>
            </View>
          </View>
        </View>

        <View style={{ alignSelf: "flex-start" }}>
          <Segmented
            options={filterOptions}
            value={filter()}
            onChange={value => {
              filter.set(value as ScheduleFilter);
            }}
          />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View {...fieldLook({ style: { flex: 1, height: 36, paddingLeft: 12, paddingRight: 6, borderRadius: 10 } })}>
            <Icon name="search" size={15} tint={colors.muted} />
            <Input
              testID="schedules-search"
              value={search()}
              placeholder={t("搜索定时任务...", "Search schedules...")}
              accessibilityLabel={t("搜索定时任务", "Search schedules")}
              onChange={({ value }) => search.set(value)}
              style={fieldText({ inWell: true })}
            />
            <If when={search().length > 0}>
              <Tool compact name="close" label={t("清除搜索", "Clear search")} onPress={() => search.set("")} />
            </If>
          </View>
          <If when={filter() !== "active" && endedCount() > 0}>
            <Menu align="end" margin={8} offset={4} {...menuPopup({ minWidth: 160 })} trigger={
              <Tool name="more-vertical" label={t("更多操作", "More actions")} />
            }>
              <Action danger disabled={clearBusy()} label={clearBusy() ? t("正在清理…", "Clearing…") : t("清理已结束任务", "Clear ended tasks")}
                onSelect={() => confirmClear.set(true)} />
            </Menu>
          </If>
        </View>

        <If when={!!m.errors().schedules}><Note error text={m.errors().schedules!} /></If>

        <If when={!m.errors().schedules && !rows().length}>
          <Card>
            <View style={{ alignItems: "center", paddingVertical: 20, gap: 10 }}>
              <Icon name="clock" size={24} tint={colors.muted} />
              <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text }}>
                {search().trim()
                  ? t("没有匹配的定时任务", "No matching schedules")
                  : filter() === "paused"
                    ? t("没有已暂停的任务", "No paused tasks")
                    : filter() === "ended"
                      ? t("没有已结束的任务", "No ended tasks")
                      : t("还没有定时任务", "No schedules yet")}
              </Text>
              <Button variant="secondary" icon="plus" label={t("手动创建", "Create manually")} onPress={() => state.openCreate()} />
            </View>
          </Card>
        </If>

        <If when={showRecommendations()}>
          <Section title={t("推荐模板", "Recommended templates")}>
            <View style={{ gap: 8 }}>
              <Each of={RECOMMENDATIONS} key={item => item.id}>{item =>
                <Card>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Icon name="spark" size={18} tint={colors.muted} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>{t(item().title[0], item().title[1])}</Text>
                      <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>{t(item().desc[0], item().desc[1])}</Text>
                    </View>
                    <Button
                      size="small"
                      variant="secondary"
                      label={t("使用", "Use")}
                      onPress={() => {
                        const prompt = t(item().prompt[0], item().prompt[1]);
                        if (p.startChat) p.startChat(prompt);
                        else state.openCreate({ title: t(item().title[0], item().title[1]), prompt });
                      }}
                    />
                  </View>
                </Card>
              }</Each>
            </View>
          </Section>
        </If>

        <If when={rows().length > 0}>
          <View style={{ gap: 6 }}>
            <Each of={rows()} key={taskKey}>{row => {
              const selected = () => !manualOpen() && selectedId() === taskKey(row());
              const nextRun = () => formatNextRun(taskNextRunAt(row()), s.settings().lang, t);
              const summary = () => [
                taskStatusOf(row()) !== "active" ? statusBadge(row()) : "",
                formatTaskFrequency(row(), t),
                taskStatusOf(row()) === "active" && nextRun() ? t("下次计划时间：", "Next run: ") + nextRun() : "",
              ].filter(Boolean).join(" · ");
              return (
                <NativeButton
                  testID={`schedule-row-${row().id}`}
                  selected={selected()}
                  onPress={() => state.selectTask(taskKey(row()))}
                  style={{
                    flexDirection: "row", alignItems: "flex-start", gap: 10,
                    paddingHorizontal: 10, paddingVertical: 10, borderRadius: 10,
                    backgroundColor: selected() ? alpha(colors.text, 0.07) : "transparent",
                  }}
                  hoverStyle={selected() ? undefined : { backgroundColor: alpha(colors.text, 0.04) }}
                >
                  <View style={{ paddingTop: 2 }}>
                    <Icon name="clock" size={16} tint={selected() ? colors.text : colors.muted} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                      {taskTitle(row())}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                      {summary()}
                    </Text>
                  </View>
                </NativeButton>
              );
            }}</Each>
          </View>
        </If>
      </View>
    </Scroll>
  );

  const detailPane = (
    <If when={detailOpen()}>
      <TaskDetailPane
        {...p}
        state={state}
        task={manualOpen() ? undefined : selectedTask()}
      />
    </If>
  );

  return (
    <If when={!p.compact} else={
      <View style={{ flex: 1, minHeight: 0 }}>
        <If when={detailOpen()} else={listPane}>{detailPane}</If>
        <If when={confirmClear()}>
          <Dialog open role="alertdialog" animation="fade" accessibilityLabel={t("清理已结束任务", "Clear ended tasks")}
            backdropStyle={backdrop()} onOpenChange={({ open }) => { if (!open && !clearBusy()) confirmClear.set(false); }}
            style={{ margin: "auto", width: 400, maxWidth: "92%" }}>
            <View style={dialogCard()}>
              <Text style={dialogTitle()}>{t(`清理全部 ${endedCount()} 个已结束任务？`, `Clear all ${endedCount()} ended tasks?`)}</Text>
              <Text style={dialogText()}>{t("此操作将移除所有已结束的定时任务，不影响进行中或已暂停的任务。", "This removes all ended schedules without affecting active or paused tasks.")}</Text>
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                <Button variant="secondary" disabled={clearBusy()} label={t("取消", "Cancel")} onPress={() => confirmClear.set(false)} />
                <Button variant="danger" busy={clearBusy()} label={t("确认清理", "Confirm clear")}
                  onPress={() => { void m.clearEndedTasks().then(ok => { if (ok) { confirmClear.set(false); state.closeDetail(); } }); }} />
              </View>
            </View>
            <DialogNotice />
          </Dialog>
        </If>
      </View>
    }>
      <View style={{ flex: 1, minHeight: 0 }}>
        <ResizablePanelGroup axis="horizontal" handleClass="h-full w-1 bg-transparent" handleThumbClass={handleThumb}
          handleAccessibilityLabel={t("调整任务详情宽度", "Resize task detail panel")}>
          <ResizablePanel minSize={300}>{listPane}</ResizablePanel>
          <ResizablePanel visible={detailOpen()} size={440} minSize={360} maxSize={640}>
            <View style={{ flex: 1, minWidth: 0, borderLeftWidth: 0.5, borderLeftColor: colors.line, backgroundColor: colors.background }}>
              {detailPane}
            </View>
          </ResizablePanel>
        </ResizablePanelGroup>
        <If when={confirmClear()}>
          <Dialog open role="alertdialog" animation="fade" accessibilityLabel={t("清理已结束任务", "Clear ended tasks")}
            backdropStyle={backdrop()} onOpenChange={({ open }) => { if (!open && !clearBusy()) confirmClear.set(false); }}
            style={{ margin: "auto", width: 400, maxWidth: "92%" }}>
            <View style={dialogCard()}>
              <Text style={dialogTitle()}>{t(`清理全部 ${endedCount()} 个已结束任务？`, `Clear all ${endedCount()} ended tasks?`)}</Text>
              <Text style={dialogText()}>{t("此操作将移除所有已结束的定时任务，不影响进行中或已暂停的任务。", "This removes all ended schedules without affecting active or paused tasks.")}</Text>
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                <Button variant="secondary" disabled={clearBusy()} label={t("取消", "Cancel")} onPress={() => confirmClear.set(false)} />
                <Button variant="danger" busy={clearBusy()} label={t("确认清理", "Confirm clear")}
                  onPress={() => { void m.clearEndedTasks().then(ok => { if (ok) { confirmClear.set(false); state.closeDetail(); } }); }} />
              </View>
            </View>
            <DialogNotice />
          </Dialog>
        </If>
      </View>
    </If>
  );
}

function TaskDetailPane(p: PageProps & {
  state: SchedulesController;
  task?: Task;
  openSession?: (id: string) => void;
}) {
  const s = p.store;
  const m = s.management;
  const t = translator(s);
  const state = p.state;
  const isNew = () => !p.task;
  const defaultWorkspaceId = () => s.workspaces()[0]?.id ?? "";

  const draft = linkedSignal<TaskEditorDraft>(() => {
    const existing = p.task;
    if (existing) return taskDraft(existing);
    return newTaskDraft(defaultWorkspaceId(), state.prefill());
  });
  const baseline = computed(() => {
    const existing = p.task;
    return JSON.stringify(existing ? taskDraft(existing) : newTaskDraft(defaultWorkspaceId(), state.prefill()));
  });
  const dirty = computed(() => JSON.stringify(draft()) !== baseline());
  const validationError = computed(() => dirty() ? draftValidationError(draft(), t) : null);

  const confirmDelete = signal(false);
  const dateOpen = signal(false);
  const historyKey = computed(() => state.detailTab() === "records" && p.task ? taskKey(p.task) : null);
  const history = linkedSignal<TaskHistory | null>(() => { historyKey(); return null; });
  const historyError = linkedSignal(() => { historyKey(); return ""; });
  const historyBusy = linkedSignal(() => historyKey() !== null);
  const detailTabs = underlineTabsLook();
  let historyVersion = 0;
  let retryBefore: string | undefined;

  const patch = (next: Partial<TaskEditorDraft>) => draft.update(prev => ({ ...prev, ...next }));

  const fetchHistory = async (task: Task, before?: string) => {
    const version = ++historyVersion;
    const next = await m.history(task, before);
    if (version !== historyVersion || historyKey() !== taskKey(task)) return;
    historyBusy.set(false);
    if (!next) {
      retryBefore = before;
      historyError.set(before ? t("无法加载更多记录。", "Could not load more records.")
        : history() ? t("无法刷新执行记录。", "Could not refresh delivery history.")
        : t("无法读取执行记录，请重试。", "Could not load delivery history. Retry."));
      return;
    }
    history.set(before ? { ...next, records: [...(history()?.records ?? []), ...next.records] } : next);
  };

  const loadHistory = (before?: string) => {
    if (!p.task || historyKey() === null) return;
    historyBusy.set(true);
    historyError.set("");
    return fetchHistory(p.task, before);
  };

  effect(() => {
    const key = historyKey();
    ++historyVersion;
    retryBefore = undefined;
    if (key !== null) untracked(() => { if (p.task) void fetchHistory(p.task); });
  });

  const frequencyChoice = computed<FrequencyChoice>(() => {
    const d = draft();
    const isWeekdays = d.frequency === "weekly" && d.weekdays.length === 5 && [1, 2, 3, 4, 5].every(day => d.weekdays.includes(day));
    return isWeekdays ? "weekdays" : d.frequency;
  });

  const frequencyItems: { value: FrequencyChoice; title: string }[] = [
    { value: "weekly", title: t("每周", "Weekly") },
    { value: "weekdays", title: t("工作日", "Weekdays") },
    { value: "daily", title: t("每天", "Daily") },
    { value: "hourly", title: t("每小时", "Every hour") },
    { value: "minutely", title: t("每分钟", "Every minute") },
    { value: "monthly", title: t("每月", "Monthly") },
    { value: "once", title: t("仅一次", "Once") },
    { value: "advanced", title: t("自定义规则", "Custom rule") },
  ];

  const targetItems = computed(() => {
    const items: { value: string; title: string }[] = [
      { value: "new_once", title: t("新建并复用会话", "New conversation (reused)") },
      { value: "new", title: t("每次新建会话", "New conversation each run") },
    ];
    if (p.task?.target?.kind === "session" || p.task?.sessionId) {
      items.unshift({ value: "session", title: t("当前关联会话", "Current conversation") });
    }
    return items;
  });

  const workspaceItems = computed(() => {
    const ws = s.workspaces();
    if (!ws.length) return [{ value: "", title: t("未分组", "Ungrouped"), disabled: true }];
    return ws.map(w => ({ value: w.id, title: w.name, keywords: [w.path] }));
  });

  const timeZoneItems = computed(() => {
    const current = draft().timeZone;
    const list = current && !COMMON_TIME_ZONES.includes(current) ? [current, ...COMMON_TIME_ZONES] : COMMON_TIME_ZONES;
    return list.map(z => ({ value: z, title: z }));
  });

  const weekdayLabels = () => [
    { id: 1, label: t("一", "M") },
    { id: 2, label: t("二", "T") },
    { id: 3, label: t("三", "W") },
    { id: 4, label: t("四", "T") },
    { id: 5, label: t("五", "F") },
    { id: 6, label: t("六", "S") },
    { id: 7, label: t("日", "S") },
  ];

  const timeValue = () => draft().frequency === "daily" ? draft().dailyTime.slice(0, 5) : (draft().start.slice(11, 16) || "09:00");
  const dateValue = () => draft().start.slice(0, 10);

  const saveBusy = () => m.busy("schedules/save");
  const toggleBusy = () => m.busy("schedules/save");
  const runBusy = () => p.task ? m.busy("task-run:" + taskKey(p.task)) : false;
  const deleteBusy = () => p.task ? m.busy("task:" + taskKey(p.task)) : false;
  const linkedSessionId = () => p.task ? taskSessionId(p.task) : undefined;

  const submit = async () => {
    const err = draftValidationError(draft(), t);
    if (err) return;
    const d = draft();
    const timing = timingFromDraft(d);
    const target = targetFromDraft(d, p.task);
    if (!p.task) {
      const ok = await m.saveTask({ title: d.title.trim(), prompt: d.prompt.trim(), timing, target });
      if (ok) state.closeDetail();
      return;
    }
    const ok = await m.saveTask({
      task: p.task,
      patch: { title: d.title.trim(), prompt: d.prompt.trim(), timing, target },
    });
    if (ok) history.set(null);
  };

  const toggleActive = async () => {
    if (!p.task) return;
    const active = taskStatusOf(p.task) !== "active";
    await m.saveTask({ task: p.task, patch: { active } });
  };

  const runNow = async () => {
    if (!p.task) return;
    const ok = await m.runTask(p.task);
    if (ok && state.detailTab() === "records") void loadHistory();
  };

  const removeTask = async () => {
    if (!p.task) return;
    const ok = await m.deleteTask(p.task);
    confirmDelete.set(false);
    if (ok) state.closeDetail();
  };

  const cancel = () => {
    if (isNew()) state.closeDetail();
    else if (p.task) draft.set(taskDraft(p.task));
  };

  return (
    <View testID="schedule-detail-pane" style={{ flex: 1, minHeight: 0, backgroundColor: colors.background }}>
      <View style={{
        flexDirection: "row", alignItems: "center", justifyContent: "space-between",
        paddingHorizontal: 14, height: 48, borderBottomWidth: 0.5, borderBottomColor: colors.line, gap: 8,
      }}>
        <If when={isNew()} else={
          <Tabs accessibilityLabel={t("任务详情视图", "Task detail tabs")} style={detailTabs.style} indicatorStyle={detailTabs.indicatorStyle}>
            <Tab {...detailTabs.tab({ selected: () => state.detailTab() === "rule" })} selected={state.detailTab() === "rule"} onPress={() => state.detailTab.set("rule")}>
              <TabTitle underline name={t("规则", "Rules")} selected={state.detailTab() === "rule"} />
            </Tab>
            <Tab {...detailTabs.tab({ selected: () => state.detailTab() === "records" })} selected={state.detailTab() === "records"} onPress={() => state.detailTab.set("records")}>
              <TabTitle underline name={t("执行记录", "Records")} selected={state.detailTab() === "records"} />
            </Tab>
          </Tabs>
        }>
          <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text }}>{t("新建定时任务", "New schedule")}</Text>
        </If>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <If when={!isNew() && !!p.task}>
            <Tool
              name={taskStatusOf(p.task!) === "active" ? "pause" : "play"}
              label={taskStatusOf(p.task!) === "active" ? t("暂停", "Pause") : t("恢复", "Resume")}
              onPress={() => { if (!toggleBusy()) void toggleActive(); }}
            />
            <Menu align="end" margin={8} offset={4} {...menuPopup({ minWidth: 150 })} trigger={
              <Tool name="more-vertical" label={t("更多操作", "More actions")} />
            }>
              <Action label={runBusy() ? t("正在运行…", "Running…") : t("立即运行", "Run now")} disabled={runBusy()} onSelect={() => void runNow()} />
              <Separator />
              <Action danger label={t("删除任务", "Delete task")} onSelect={() => confirmDelete.set(true)} />
            </Menu>
          </If>
          <Tool name="close" label={t("关闭", "Close")} onPress={() => state.closeDetail()} />
        </View>
      </View>

      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 16 }}>
        <If when={isNew() || state.detailTab() === "rule"}>
          <If when={!!p.task}>
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 18, fontWeight: "600", color: colors.text }}>{taskTitle(p.task!)}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {taskStatusOf(p.task!) === "active"
                  ? t("下次运行：", "Next run: ") + (formatNextRun(taskNextRunAt(p.task!), s.settings().lang, t) || formatTaskFrequency(p.task!, t))
                  : taskStatusOf(p.task!) === "paused" ? t("已暂停", "Paused") : t("已结束", "Ended")}
              </Text>
            </View>
          </If>

          <Field
            testID="schedule-title-input"
            label={t("名称", "Name")}
            hint={t("输入任务名称", "Enter task name")}
            value={draft().title}
            change={title => patch({ title: title.slice(0, 120) })}
          />

          <Field
            testID="schedule-prompt-input"
            label={t("执行指令", "Instruction")}
            hint={t("描述到期后要执行的工作", "Describe what should run when scheduled")}
            multiline
            value={draft().prompt}
            change={prompt => patch({ prompt })}
          />

          <Section title={t("执行位置", "Destination")}>
            <Card>
              <View style={{ gap: 12 }}>
                <SelectRow
                  label={t("执行方式", "Target")}
                  value={draft().target}
                  current={targetItems().find(i => i.value === draft().target)?.title ?? draft().target}
                  items={targetItems()}
                  onChange={value => {
                    const nextTarget = value as TaskEditorDraft["target"];
                    patch({
                      target: nextTarget,
                      workspaceId: nextTarget === "session" ? "" : (draft().workspaceId || defaultWorkspaceId()),
                    });
                  }}
                />
                <If when={draft().target !== "session"}>
                  <SelectRow
                    label={t("工作区", "Workspace")}
                    value={draft().workspaceId}
                    searchable
                    current={workspaceItems().find(i => i.value === draft().workspaceId)?.title ?? t("未分组", "Ungrouped")}
                    items={workspaceItems()}
                    onChange={workspaceId => patch({ workspaceId })}
                  />
                </If>
              </View>
            </Card>
          </Section>

          <Section title={t("执行规则", "Schedule rule")}>
            <Card>
              <View style={{ gap: 12 }}>
                <SelectRow
                  label={t("重复频率", "Repeat")}
                  value={frequencyChoice()}
                  current={frequencyItems.find(i => i.value === frequencyChoice())?.title ?? ""}
                  items={frequencyItems}
                  onChange={val => {
                    const choice = val as FrequencyChoice;
                    if (choice === "weekdays") patch({ frequency: "weekly", weekdays: [1, 2, 3, 4, 5] });
                    else patch({ frequency: choice });
                  }}
                />

                <If when={draft().frequency !== "once" && draft().frequency !== "advanced"}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <Text style={{ fontSize: 13, color: colors.text }}>{t("间隔", "Interval")}</Text>
                    <NumberInput
                      value={draft().interval}
                      min={1}
                      accessibilityLabel={t("间隔", "Interval")}
                      onChange={({ value }) => {
                        if (value != null && Number.isFinite(value)) patch({ interval: Math.max(1, Math.floor(value)) });
                      }}
                      class={numberInputClasses.frame}
                      style={{ width: 124 }}
                      inputStyle={{ ...numberInputText(), textAlign: "center" }}
                      {...numberInputSteps("split", "w-8", 14)}
                    />
                  </View>
                </If>

                <If when={draft().frequency === "weekly"}>
                  <View style={{ gap: 6 }}>
                    <Text style={{ fontSize: 13, color: colors.text }}>{t("星期", "Weekdays")}</Text>
                    <ToggleGroup axis="horizontal" style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                      <Each of={weekdayLabels()} key={d => d.id}>{day => {
                        const on = () => draft().weekdays.includes(day().id);
                        return (
                          <ToggleButton
                            label={day().label}
                            on={on()}
                            onPress={() => patch({
                              weekdays: on()
                                ? draft().weekdays.filter(x => x !== day().id)
                                : [...draft().weekdays, day().id].sort((a, b) => a - b),
                            })}
                          />
                        );
                      }}</Each>
                    </ToggleGroup>
                  </View>
                </If>

                <If when={draft().frequency === "monthly"}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <Text style={{ fontSize: 13, color: colors.text }}>{t("每月几号", "Day of month")}</Text>
                    <NumberInput
                      value={draft().monthDay}
                      min={1}
                      max={31}
                      accessibilityLabel={t("每月几号", "Day of month")}
                      onChange={({ value }) => {
                        if (value != null && Number.isFinite(value)) patch({ monthDay: Math.max(1, Math.min(31, Math.floor(value))) });
                      }}
                      class={numberInputClasses.frame}
                      style={{ width: 124 }}
                      inputStyle={{ ...numberInputText(), textAlign: "center" }}
                      {...numberInputSteps("split", "w-8", 14)}
                    />
                  </View>
                </If>

                <If when={draft().frequency === "once"}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <Text style={{ fontSize: 13, color: colors.text }}>{t("日期", "Date")}</Text>
                    <DatePicker
                      value={dateValue()}
                      onChange={({ value }) => {
                        const next = typeof value === "string" ? value : null;
                        if (next) patch({ start: `${next}T${timeValue()}:00` });
                      }}
                      onOpenChange={({ open }) => dateOpen.set(open)}
                      accessibilityLabel={t("日期", "Date")}
                      {...datePickerLook()}
                      renderItem={item => <CalendarItem item={item} />}
                      trigger={<DateTrigger title={dateValue().replaceAll("-", "/")} open={dateOpen()} />}
                    />
                  </View>
                </If>

                <If when={draft().frequency !== "advanced" && draft().frequency !== "minutely" && draft().frequency !== "hourly"}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <Text style={{ fontSize: 13, color: colors.text }}>{t("时间", "Time")}</Text>
                    <TimeField
                      value={timeValue()}
                      precision="minute"
                      hourCycle="h23"
                      accessibilityLabel={t("时间", "Time")}
                      class={timeFieldClass}
                      style={{ flexDirection: "row", gap: 2 }}
                      onChange={({ value }) => {
                        if (!value) return;
                        const hhmm = value.slice(0, 5);
                        if (draft().frequency === "daily") patch({ dailyTime: hhmm });
                        else patch({ start: `${dateValue()}T${hhmm}:00` });
                      }}
                      renderSegment={seg => <TimeSegment label={seg.label} />}
                    />
                  </View>
                </If>

                <SelectRow
                  label={t("时区", "Time zone")}
                  value={draft().timeZone}
                  searchable
                  current={draft().timeZone}
                  items={timeZoneItems()}
                  onChange={timeZone => patch({ timeZone })}
                />
              </View>
            </Card>
          </Section>

          <If when={draft().frequency === "advanced"}>
            <Field
              label={t("自定义规则（RRULE 或 Cron）", "Custom rule (RRULE or Cron)")}
              hint="0 9 * * 1-5"
              multiline
              value={draft().rrule}
              change={rrule => patch({ rrule })}
            />
          </If>

          <If when={!!validationError()}>
            <Note error text={validationError()!} />
          </If>
        </If>

        <If when={!isNew() && state.detailTab() === "records"}>
          <If when={historyBusy() && !history()}>
            <View style={{ paddingVertical: 28, alignItems: "center", gap: 8 }}>
              <Spinner size={18} tint={colors.muted} />
              <Note text={t("正在加载执行记录…", "Loading delivery history…")} />
            </View>
          </If>
          <If when={!!historyError()}>
            <Card>
              <View style={{ gap: 10, alignItems: "flex-start" }}>
                <Note error text={historyError()} />
                <Button size="small" variant="secondary" label={t("重试", "Retry")} onPress={() => void loadHistory(retryBefore)} />
              </View>
            </Card>
          </If>
          <If when={!!history() && !history()!.records.length}>
            <View style={{ paddingVertical: 28, alignItems: "center", gap: 8 }}>
              <Icon name="clock" size={22} tint={colors.muted} />
              <Note text={t("暂无执行记录。", "No delivery records yet.")} />
            </View>
          </If>
          <If when={!!history() && history()!.records.length > 0}>
            <View style={{ gap: 8 }}>
              <Each of={history()!.records} key="index">{record =>
                <Card>
                  <View style={{ gap: 6 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>
                        {formatNextRun(record().scheduledAt ?? record().deliveredAt, s.settings().lang, t) || record().deliveredAt || ""}
                      </Text>
                      <If when={!!record().targetSessionId && !!p.openSession}>
                        <Button size="small" variant="secondary" label={t("打开会话", "Open session")}
                          onPress={() => p.openSession?.(record().targetSessionId!)} />
                      </If>
                    </View>
                    <If when={!!record().prompt}>
                      <Text style={{ fontSize: 13, color: colors.muted, numberOfLines: 3 }}>{record().prompt}</Text>
                    </If>
                  </View>
                </Card>
              }</Each>
              <If when={!!history()!.nextBefore && !historyError()}>
                <Button variant="secondary" busy={historyBusy()} label={t("加载更多", "Load more")}
                  onPress={() => void loadHistory(history()!.nextBefore)} />
              </If>
            </View>
          </If>
        </If>
      </Scroll>

      <If when={!isNew() && !!linkedSessionId() && !!p.openSession}>
        <View style={{
          flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between",
          paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 0.5, borderTopColor: colors.line, gap: 10,
        }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{t("关联会话", "Linked conversation")}</Text>
          <Button size="small" variant="secondary" label={t("打开会话", "Open conversation")}
            onPress={() => p.openSession?.(linkedSessionId()!)} />
        </View>
      </If>

      <If when={isNew() || state.detailTab() === "rule" || dirty()}>
        <View style={{
          flexDirection: "row", alignItems: "center", justifyContent: "space-between",
          paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 0.5, borderTopColor: colors.line, gap: 8,
        }}>
          <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>
            {dirty() ? t("有未保存的更改", "Unsaved changes") : ""}
          </Text>
          <Button variant="ghost" disabled={saveBusy() || (!isNew() && !dirty())} label={t("取消", "Cancel")} onPress={cancel} />
          <Button
            testID="schedule-save-button"
            busy={saveBusy()}
            disabled={saveBusy() || (!isNew() && !dirty()) || !!validationError()}
            label={isNew() ? t("创建", "Create") : t("保存", "Save")}
            onPress={() => void submit()}
          />
        </View>
      </If>

      <If when={confirmDelete() && !!p.task}>
        <Dialog open role="alertdialog" animation="fade" accessibilityLabel={t("删除任务", "Delete task")}
          backdropStyle={backdrop()} onOpenChange={({ open }) => { if (!open && !deleteBusy()) confirmDelete.set(false); }}
          style={{ margin: "auto", width: 400, maxWidth: "92%" }}>
          <View style={dialogCard()}>
            <Text style={dialogTitle()}>{t("删除这个定时任务？", "Delete this schedule?")}</Text>
            <Text style={dialogText()}>{taskTitle(p.task!)}</Text>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button variant="secondary" disabled={deleteBusy()} label={t("取消", "Cancel")} onPress={() => confirmDelete.set(false)} />
              <Button variant="danger" busy={deleteBusy()} label={t("确认删除", "Confirm delete")} onPress={() => void removeTask()} />
            </View>
          </View>
          <DialogNotice />
        </Dialog>
      </If>
    </View>
  );
}
