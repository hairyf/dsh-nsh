import { Entry, Actions, Field, Note } from "../../../../../client/app/pages/layout";
import { scheduleText, type CheckResult } from "./detail-timing";
import { cleanup, signal, Text, View } from "nsh";
import { DatePicker, TimeField } from "nsh/base";
import {
  Button,
  colors,
  CalendarItem,
  datePickerLook,
  DateTrigger,
  timeFieldClass,
  TimeSegment,
} from "../../../../../client/components/gallery-ui";
import type { ChatProps } from "../contracts";
import { Check, PickOne } from "../selectors/choices";
import { scheduleStatus, type ScheduleView } from "./detail-data";

// schedules.js: only a Bot's active tasks appear in the drawer. The full list
// below also keeps paused tasks so that pausing is reversible.
export function Schedules(p: { chat: ChatProps; open?: () => void }) {
  const { api, t, target } = p.chat;
  const text = scheduleText(t);
  const state = signal<ScheduleView | undefined>(undefined),
    error = signal(""),
    busy = signal(false),
    editing = signal(false),
    removing = signal("");
  const dateOpen = signal(false);
  const title = signal(""),
    prompt = signal(""),
    kind = signal("daily"),
    time = signal("09:00"),
    minutes = signal("1"),
    unit = signal("hours"),
    mode = signal("prompt"),
    script = signal(""),
    note = signal(""),
    noteId = signal(""),
    expanded = signal(""),
    at = signal(text.inAnHour()),
    days = signal<number[]>([1, 2, 3, 4, 5]);
  const tasks = () => state()?.tasks?.filter((task) => task.botId === target.id) ?? [];
  const active = () => tasks().filter((task) => task.status === "active");
  const blocked = () => busy() || p.chat.readOnly;
  let closed = false,
    kindTouched = false;
  let timer: ReturnType<typeof setTimeout> | undefined,
    confirm: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(confirm);
  });
  async function load(change?: () => Promise<unknown>) {
    if (busy() || (change && p.chat.readOnly)) return;
    clearTimeout(timer);
    busy.set(true);
    error.set("");
    try {
      if (change) {
        await change();
        if (closed) return;
        editing.set(false);
        removing.set("");
      }
      const view = await api.call<ScheduleView>("schedules", {});
      if (!closed) state.set(view);
    } catch (e) {
      if (!closed) error.set(String(e));
    } finally {
      if (!closed) {
        busy.set(false);
        timer = setTimeout(() => load(), state()?.pending ? text.PENDING_POLL_MS : text.POLL_MS);
      }
    }
  }
  void load();
  function switchMode(value: string) {
    mode.set(value);
    error.set("");
    note.set("");
    if (!kindTouched) {
      if (value === "script") {
        kind.set("every");
        minutes.set("5");
        unit.set("minutes");
      } else kind.set("daily");
    }
  }
  function begin() {
    kindTouched = false;
    title.set("");
    prompt.set("");
    script.set("");
    at.set(text.inAnHour());
    time.set("09:00");
    days.set([1, 2, 3, 4, 5]);
    minutes.set("1");
    unit.set("hours");
    switchMode(!state()?.available && state()?.scriptAvailable ? "script" : "prompt");
    editing.set(true);
  }
  async function check(id?: string) {
    if (blocked() || closed || (!id && !script().trim())) return;
    busy.set(true);
    clearTimeout(timer);
    error.set("");
    note.set("");
    noteId.set(id ?? "");
    try {
      const payload = await api.call<{ view?: ScheduleView; result?: CheckResult }>(
        id ? "schedule-run" : "schedule-test",
        id
          ? { id, dryRun: false }
          : {
              target: target.id,
              title: title().trim() || "Check draft",
              script: script(),
              prompt: prompt(),
            },
      );
      if (closed) return;
      if (payload.view) state.set(payload.view);
      if (payload.result?.outcome === "error") error.set(text.formatCheckOutcome(payload.result));
      else if (payload.result)
        note.set(text.formatCheckOutcome({ ...payload.result, dryRun: !id }));
    } catch (e) {
      if (!closed) error.set(String(e));
    } finally {
      if (!closed) {
        busy.set(false);
        timer = setTimeout(() => load(), text.POLL_MS);
      }
    }
  }
  function create() {
    void load(async () => {
      const frequency = kind();
      const invalid = t("请选择有效的日期和时间", "Pick a date and time");
      if (frequency === "every" && (!Number.isFinite(+minutes()) || +minutes() < 1))
        throw Error(invalid);
      if (frequency === "weekly" && !days().length)
        throw Error(t("请至少选择一天", "Pick at least one day"));
      if (frequency === "at" && !Number.isFinite(Date.parse(at()))) throw Error(invalid);
      if (
        (frequency === "daily" || frequency === "weekly") &&
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(time())
      )
        throw Error(invalid);
      const when = text.timing(frequency, at(), minutes(), unit(), days(), time());
      await api.call("schedule-create", {
        target: target.id,
        title: title(),
        prompt: prompt(),
        when,
        ...(mode() === "script" ? { mode: "script", script: script() } : {}),
      });
      if (!closed) {
        title.set("");
        prompt.set("");
      }
    });
  }
  return (
    <View style={{ gap: 6 }}>
      <If when={!!p.open}>
        <Entry
          icon="clock"
          title={
            t("定时任务", "Scheduled tasks") + (active().length ? " · " + active().length : "")
          }
          detail={
            state() && !active().length
              ? scheduleStatus(state(), t) ||
                t("还没有定时任务，去添加", "No scheduled tasks yet. Add one")
              : undefined
          }
          onPress={() => p.open?.()}
        />
        <Each of={active().slice(0, 3)} key={(x) => x.id}>
          {(task) => (
            <Button
              variant="ghost"
              label={task().title + " · " + text.timingText(task())}
              onPress={() => p.open?.()}
            />
          )}
        </Each>
      </If>
      <If when={!p.open}>
        <If when={!!scheduleStatus(state(), t)}>
          <Note text={scheduleStatus(state(), t)} />
        </If>
        <If
          when={
            state()?.canEnable &&
            !state()?.restartRequired &&
            !state()?.pending &&
            !state()?.available
          }
        >
          <Button
            disabled={blocked()}
            label={t("开启定时任务", "Turn on scheduled tasks")}
            onPress={() => load(() => api.call("schedule-enable", {}))}
          />
        </If>
        <Each of={tasks()} key={(x) => x.id}>
          {(task) => (
            <View
              style={{
                gap: 8,
                borderBottomWidth: 1,
                borderColor: colors.border,
                paddingVertical: 12,
              }}
            >
              <Button
                variant="ghost"
                label={task().title}
                onPress={() => expanded.set(expanded() === task().id ? "" : task().id)}
              />
              <Text style={{ color: colors.muted }}>
                {[text.timingText(task()), text.nextText(task()), ...text.scriptHintParts(task())]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <If when={expanded() === task().id}>
                <Text style={{ color: colors.text }}>{task().prompt ?? ""}</Text>
              </If>
              <If when={noteId() === task().id && !!note()}>
                <Note text={note()} />
              </If>
              <Actions>
                <If when={task().mode === "script"}>
                  <Button
                    variant="ghost"
                    disabled={blocked()}
                    label={t("立即运行", "Run now")}
                    onPress={() => check(task().id)}
                  />
                </If>
                <If
                  when={
                    (state()?.available || task().mode === "script") && text.canPauseTask(task())
                  }
                >
                  <Button
                    variant="secondary"
                    label={task().status === "active" ? t("暂停", "Pause") : t("恢复", "Resume")}
                    disabled={blocked()}
                    onPress={() =>
                      load(() =>
                        api.call("schedule-pause", {
                          id: task().id,
                          sessionId: task().sessionId,
                          active: task().status !== "active",
                        }),
                      )
                    }
                  />
                </If>
                <Button
                  variant="ghost"
                  disabled={blocked()}
                  label={
                    removing() === task().id
                      ? t("确认删除", "Confirm deletion")
                      : t("删除", "Delete")
                  }
                  onPress={() => {
                    if (removing() !== task().id) {
                      removing.set(task().id);
                      clearTimeout(confirm);
                      confirm = setTimeout(() => removing.set(""), 3000);
                    } else
                      void load(() =>
                        api.call("schedule-delete", { id: task().id, sessionId: task().sessionId }),
                      );
                  }}
                />
                <If when={removing() === task().id}>
                  <Button
                    variant="ghost"
                    label={t("取消", "Cancel")}
                    onPress={() => removing.set("")}
                  />
                </If>
              </Actions>
            </View>
          )}
        </Each>
        <If when={(state()?.available || state()?.scriptAvailable) && !editing()}>
          <Button
            testID="bot-schedule-new"
            variant="ghost"
            icon="plus"
            disabled={blocked()}
            label={t("新建任务", "New task")}
            onPress={begin}
          />
        </If>
        <If when={editing()}>
          <View style={{ gap: 16 }}>
            <Note text={target.name} />
            <If when={state()?.scriptAvailable && state()?.available}>
              <PickOne
                t={t}
                id="bot-schedule-mode"
                label={t("模式", "Mode")}
                value={mode()}
                disabled={blocked()}
                pick={switchMode}
                items={[
                  { value: "prompt", title: t("提示词", "Prompt") },
                  { value: "script", title: t("检查脚本", "Check script") },
                ]}
              />
            </If>
            <If when={mode() === "script"}>
              <Field
                label={t("检查脚本", "Check script")}
                value={script()}
                multiline
                change={(value) => {
                  script.set(value);
                  note.set("");
                }}
              />
              <Button
                variant="ghost"
                disabled={blocked() || !script().trim()}
                label={t("测试脚本", "Test script")}
                onPress={() => check()}
              />
              <If when={!noteId() && !!note()}>
                <Note text={note()} />
              </If>
            </If>
            <Field
              label={t("标题", "Title")}
              value={title()}
              change={(value) => title.set(value)}
            />
            <Field
              label={t("提示词", "Prompt")}
              value={prompt()}
              multiline
              change={(value) => prompt.set(value)}
            />
            <PickOne
              id="bot-schedule-frequency"
              label={t("重复", "Repeat")}
              disabled={blocked()}
              t={t}
              value={kind()}
              items={text.kinds}
              pick={(v) => {
                kindTouched = true;
                kind.set(v);
              }}
            />
            <If when={kind() === "at"}>
              <DatePicker
                value={at().slice(0, 10)}
                onChange={({ value }) => {
                  if (typeof value === "string") at.set(value + at().slice(10));
                }}
                onOpenChange={({ open }) => dateOpen.set(open)}
                accessibilityLabel={t("日期", "Date")}
                {...datePickerLook()}
                renderItem={(item) => <CalendarItem item={item} />}
                trigger={
                  <DateTrigger title={at().slice(0, 10).replaceAll("-", "/")} open={dateOpen()} />
                }
              />
            </If>
            <If when={kind() === "every"}>
              <PickOne
                t={t}
                id="bot-schedule-unit"
                label={t("间隔", "Interval")}
                value={unit()}
                items={text.units}
                disabled={blocked()}
                pick={(v) => unit.set(v)}
              />
              <Field
                label={t("间隔", "Interval")}
                value={minutes()}
                change={(value) => minutes.set(value)}
              />
            </If>
            <If when={kind() !== "every"}>
              <TimeField
                value={kind() === "at" ? at().slice(11, 16) : time()}
                precision="minute"
                hourCycle="h23"
                accessibilityLabel={t("时间", "Time")}
                class={timeFieldClass}
                style={{ flexDirection: "row", gap: 2 }}
                onChange={({ value }) => {
                  if (!value) return;
                  if (kind() === "at") at.set(at().slice(0, 11) + value.slice(0, 5));
                  else time.set(value.slice(0, 5));
                }}
                renderSegment={(segment) => <TimeSegment label={segment.label} />}
              />
            </If>
            <If when={kind() === "weekly"}>
              <Each of={[1, 2, 3, 4, 5, 6, 7]}>
                {(day) => (
                  <Check
                    label={t(
                      "周" + ("一二三四五六日"[day() - 1] ?? ""),
                      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][day() - 1]!,
                    )}
                    disabled={blocked()}
                    checked={days().includes(day())}
                    change={() =>
                      days.set(
                        days().includes(day())
                          ? days().filter((d) => d !== day())
                          : [...days(), day()].sort(),
                      )
                    }
                  />
                )}
              </Each>
            </If>
            <Actions>
              <Button
                disabled={busy()}
                variant="ghost"
                label={t("取消", "Cancel")}
                onPress={() => editing.set(false)}
              />
              <Button
                disabled={blocked() || !(mode() === "script" ? script() : prompt()).trim()}
                label={t("创建", "Create")}
                onPress={create}
              />
            </Actions>
          </View>
        </If>
      </If>
      <If when={!!error()}>
        <Note error text={error()} />
        <Button variant="ghost" label={t("重试", "Retry")} onPress={() => load()} />
      </If>
    </View>
  );
}
