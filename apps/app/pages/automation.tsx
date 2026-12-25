import { signal, View } from "nsh";
import { Badge, Button, Card, Section, Segmented } from "../../../components/gallery-ui/index";
import type {
  Task,
  TaskHistory,
  TaskTarget,
  Timing,
} from "../../../shared/contracts/management";
import { taskActive, taskKey, taskRule, taskTitle } from "../../../shared/management";
import {
  Actions,
  Entry,
  Field,
  Note,
  Page,
  type PageProps,
  Remove,
  Save,
  translator,
} from "./layout";

export function Schedules(p: PageProps) {
  const s = p.store,
    m = s.management,
    t = translator(s);
  m.observe(s, () => "schedules");
  const filter = signal("all"),
    opened = signal("");
  const close = () => opened.set("");
  const rows = () =>
    m.tasks().filter((task) => filter() === "all" || (filter() === "active") === taskActive(task));
  return (
    <Page
      id="schedules"
      compact={p.compact}
      title={t("定时任务", "Schedules")}
      actions={
        <Actions>
          <Button
            label={t("刷新", "Refresh")}
            variant="ghost"
            icon="undo"
            onPress={() => {
              close();
              m.refresh("schedules");
            }}
          />
          <Button
            label={t("新建", "New")}
            disabled={!!m.errors().schedules}
            icon="plus"
            onPress={() => opened.set("new")}
          />
        </Actions>
      }
    >
      <Segmented
        fill
        options={[
          { value: "all", label: t("全部", "All") },
          { value: "active", label: t("进行中", "Active") },
          { value: "off", label: t("未激活", "Inactive") },
        ]}
        value={filter()}
        onChange={(value) => {
          close();
          filter.set(value);
        }}
      />
      <If when={opened() === "new"}>
        <Card title={t("新建任务", "New task")}>
          <ScheduleForm {...p} close={close} />
        </Card>
      </If>
      <Section title={t("任务", "Tasks")} note={String(rows().length)}>
        <If when={!!m.errors().schedules}>
          <Note error text={m.errors().schedules!} />
        </If>
        <If when={!m.errors().schedules && !rows().length}>
          <Note text={t("当前分类没有任务。", "No tasks in this filter.")} />
        </If>
        <Each of={rows()} key={taskKey}>
          {(row) => (
            <View style={{ gap: 10 }}>
              <Entry
                icon="clock"
                title={taskTitle(row())}
                detail={taskRule(row())}
                trailing={
                  <Badge
                    label={
                      row().status ??
                      (taskActive(row()) ? t("进行中", "Active") : t("未激活", "Inactive"))
                    }
                  />
                }
                expanded={opened() === taskKey(row())}
                onPress={() => opened.set(opened() === taskKey(row()) ? "" : taskKey(row()))}
              />
              <If when={opened() === taskKey(row())}>
                <TaskDetails {...p} task={row()} close={close} />
              </If>
            </View>
          )}
        </Each>
      </Section>
    </Page>
  );
}

function TaskDetails(p: PageProps & { task: Task; close: () => void }) {
  const m = p.store.management,
    t = translator(p.store);
  const editing = signal(false),
    confirm = signal(false),
    history = signal<TaskHistory | null>(null);
  const load = (before?: string) => {
    const next = m.history(p.task, before);
    if (next)
      history.set(
        before ? { ...next, records: [...(history()?.records ?? []), ...next.records] } : next,
      );
  };
  return (
    <View style={{ gap: 10 }}>
      <Note text={p.task.prompt} />
      <Note
        text={[
          p.task.target?.kind,
          p.task.target?.kind === "session" ? p.task.target.sessionId : p.task.sessionId,
          p.task.lastDelivery?.deliveredAt,
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <If
        when={editing()}
        else={
          <Actions>
            <Button
              label={t("编辑", "Edit")}
              variant="secondary"
              onPress={() => editing.set(true)}
            />
            <Button
              label={confirm() ? t("确认运行", "Confirm run") : t("立即运行", "Run now")}
              onPress={() => {
                if (!confirm()) {
                  confirm.set(true);
                  return;
                }
                confirm.set(false);
                if (m.runTask(p.task)) history.set(null);
              }}
            />
            <If when={confirm()}>
              <Button
                label={t("取消", "Cancel")}
                variant="ghost"
                onPress={() => confirm.set(false)}
              />
            </If>
            <Button label={t("运行历史", "Run history")} variant="ghost" onPress={() => load()} />
            <Remove
              store={p.store}
              remove={() => {
                if (m.deleteTask(p.task)) p.close();
              }}
            />
          </Actions>
        }
      >
        <ScheduleForm {...p} initial={p.task} close={() => editing.set(false)} />
      </If>
      <If when={!!history()}>
        <If when={!history()?.records.length}>
          <Note text={t("暂无投递记录", "No deliveries yet")} />
        </If>
        <Each of={history()?.records ?? []}>
          {(run) => (
            <Note
              text={[run().scheduledAt, run().deliveredAt, run().targetSessionId, run().prompt]
                .filter(Boolean)
                .join(" · ")}
            />
          )}
        </Each>
        <If when={!!history()?.nextBefore}>
          <Button
            variant="ghost"
            label={t("更早记录", "Earlier deliveries")}
            onPress={() => load(history()?.nextBefore)}
          />
        </If>
        <If when={history()?.earlierRecordsPruned}>
          <Note text={t("部分旧记录已清理。", "Earlier records were pruned.")} />
        </If>
      </If>
    </View>
  );
}

function ScheduleForm(p: PageProps & { initial?: Task; close: () => void }) {
  // Capture the catalog row seen when opening the form; never rebase a stale edit.
  const task = p.initial,
    s = p.store,
    t = translator(s);
  const title = signal(task ? taskTitle(task) : ""),
    prompt = signal(task?.prompt ?? "");
  const kind = signal(task ? "keep" : "daily"),
    zone = signal(task?.timeZone ?? "UTC");
  const time = signal(task?.time ?? "09:00:00"),
    date = signal(""),
    days = signal(task?.weekdays ?? [1, 2, 3, 4, 5]);
  const rule = signal(task?.expression ?? "0 9 * * 1-5"),
    interval = signal(String(task?.everySeconds ?? 3600));
  const destination = signal(s.activeSessionId() ? "session" : "new_once"),
    session = signal(s.activeSessionId() ?? "");
  const timing = (): Timing | undefined => {
    const clock = {
      time: time().trim().length === 5 ? `${time().trim()}:00` : time().trim(),
      time_zone: zone().trim(),
    };
    switch (kind()) {
      case "daily":
        return { kind: "daily", daily: clock };
      case "weekly":
        return { kind: "weekly", weekly: { ...clock, weekdays: days() } };
      case "at":
        return { kind: "at", at: { ...clock, date: date().trim() } };
      case "cron":
        return { kind: "cron", cron: { expression: rule().trim(), time_zone: clock.time_zone } };
      case "every":
        return { kind: "every", every_seconds: Number(interval()) };
    }
  };
  const valid = () => {
    if (!title().trim() || !prompt().trim() || (!task && destination() === "session" && !session()))
      return false;
    if (kind() === "keep")
      return !!task && (title().trim() !== taskTitle(task) || prompt().trim() !== task.prompt);
    if (kind() === "every") return Number.isInteger(Number(interval())) && Number(interval()) >= 60;
    if (!zone().trim()) return false;
    if (kind() === "cron") return rule().trim().split(/\s+/).length === 5;
    return (
      !!time().trim() &&
      (kind() !== "weekly" || !!days().length) &&
      (kind() !== "at" || !!date().trim())
    );
  };
  const save = () => {
    const target: TaskTarget =
      destination() === "session"
        ? { kind: "session", sessionId: session() }
        : { kind: destination() === "new" ? "new" : "new_once" };
    const name = title().trim(),
      text = prompt().trim();
    if (
      s.management.saveTask(
        task
          ? {
              task,
              patch: {
                title: name !== taskTitle(task) ? name : undefined,
                prompt: text !== task.prompt ? text : undefined,
                timing: timing(),
              },
            }
          : { title: name, prompt: text, timing: timing()!, target },
      )
    )
      p.close();
  };
  return (
    <View style={{ gap: 10 }}>
      <Field label={t("名称", "Name")} value={title()} change={(v) => title.set(v)} />
      <Field
        label={t("指令", "Instruction")}
        multiline
        value={prompt()}
        change={(v) => prompt.set(v)}
      />
      <If when={!task}>
        <Segmented
          fill
          options={[
            { value: "session", label: t("已有会话", "Session") },
            { value: "new_once", label: t("新建一次", "New once") },
            { value: "new", label: t("每次新建", "New each run") },
          ]}
          value={destination()}
          onChange={(v) => destination.set(v)}
        />
        <If when={destination() === "session"}>
          <Actions>
            <Each of={s.sessions().filter((row) => !row.archived)} key={(row) => row.id}>
              {(row) => (
                <Button
                  variant="secondary"
                  label={row().title || row().id}
                  selected={session() === row().id}
                  onPress={() => session.set(row().id)}
                />
              )}
            </Each>
          </Actions>
        </If>
      </If>
      <Actions>
        <Each
          of={[
            ...(task ? [["keep", t("保持原计划", "Keep schedule")]] : []),
            ["daily", t("每天", "Daily")],
            ["weekly", t("每周", "Weekly")],
            ["every", t("间隔", "Interval")],
            ["at", t("仅一次", "Once")],
            ["cron", "Cron"],
          ]}
        >
          {(option) => (
            <Button
              label={option()[1]}
              variant="secondary"
              selected={kind() === option()[0]}
              onPress={() => kind.set(option()[0])}
            />
          )}
        </Each>
      </Actions>
      <If when={kind() === "weekly"}>
        <Actions>
          <Each of={[1, 2, 3, 4, 5, 6, 7]}>
            {(day) => (
              <Button
                variant="secondary"
                label={t(
                  "周" + "一二三四五六日"[day() - 1],
                  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][day() - 1],
                )}
                selected={days().includes(day())}
                onPress={() =>
                  days.update((old) =>
                    old.includes(day()) ? old.filter((n) => n !== day()) : [...old, day()].sort(),
                  )
                }
              />
            )}
          </Each>
        </Actions>
      </If>
      <If when={kind() === "at"}>
        <Field label="YYYY-MM-DD" value={date()} change={(v) => date.set(v)} />
      </If>
      <If when={["daily", "weekly", "at"].includes(kind())}>
        <Field label="HH:mm:ss" value={time()} change={(v) => time.set(v)} />
      </If>
      <If when={kind() === "every"}>
        <Field
          label={t("间隔秒数（至少 60）", "Seconds (minimum 60)")}
          value={interval()}
          change={(v) => interval.set(v)}
        />
      </If>
      <If when={kind() === "cron"}>
        <Field label="Cron" value={rule()} change={(v) => rule.set(v)} />
      </If>
      <If when={kind() !== "every" && kind() !== "keep"}>
        <Field label={t("时区", "Time zone")} value={zone()} change={(v) => zone.set(v)} />
      </If>
      <Save store={s} valid={valid()} save={save} cancel={p.close} />
    </View>
  );
}
