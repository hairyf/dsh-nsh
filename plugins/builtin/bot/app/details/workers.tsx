// Adapted from DS Bot a6b1ddc client/worker-view.js and worker-dispatch.js (Apache-2.0).
import {
  cleanup,
  computed,
  effect,
  platform,
  Scroll,
  type ScrollRef,
  signal,
  untracked,
  View,
} from "nsh";
import { Input } from "nsh/base";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import { Button, Status, inputLook } from "../../../../../client/components/gallery-ui";
import { Markdown } from "../../../../../client/components/longbridge/gallery-markdown";
import { WorkerFace, WorkerReport, workerState } from "./worker-card";
import { Elapsed } from "../conversation/reply-activity";
import { elapsedLabel } from "../conversation/reply-status";
import { ConversationSelector } from "../../../../../client/app/ui/palette";
import type { Message } from "../../shared/api";
import {
  asksUser,
  pending,
  teamRouting,
  workerBelongsTo,
  workerHistory,
  workerLabel,
  workerSelection,
  type Worker,
  type WorkerChoice,
  type WorkerStep,
} from "../../shared/worker";
import type { ChatProps, DetailsProps } from "../contracts";
import { ApprovalCard } from "../conversation/reply-pending";
import { newDraft } from "../conversation/reply-draft";
import { Models, Thinking } from "../selectors/bot-selectors";

type Props = {
  chat: ChatProps;
  selection: DetailsProps["worker"];
  started: (worker: Worker) => void;
};

export function WorkerDispatch(p: { chat: ChatProps; item: Message; open: (id: string) => void }) {
  const { t } = p.chat;
  const reply = p.item.reply ?? p.item;
  const started = p.item.reply?.workers;
  const worker = (id: string) => p.chat.target.workers?.find((w) => w.id === id);
  const rows =
    started ??
    (reply.workerId
      ? [{ id: reply.workerId, title: t("查看工作会话", "View Worker Session") }]
      : []);
  return (
    <Actions>
      <If when={!!started}>
        <Note
          error={!rows.length}
          text={
            !rows.length
              ? t("工作会话启动失败", "Couldn't start the Worker Session")
              : rows.length === 1
                ? t("已启动工作会话", "Started Worker Session")
                : t(
                    "已启动 " + rows.length + " 个工作会话",
                    "Started " + rows.length + " Worker Sessions",
                  )
          }
        />
      </If>
      <If when={!started && !!reply.name}>
        <Note text={reply.name!} />
      </If>
      <Each of={rows}>
        {(row) => (
          <If when={!!row().id} else={<Note text={row().title ?? ""} />}>
            <If when={!!worker(row().id)}>
              <WorkerFace chat={p.chat} worker={worker(row().id)!} size={18} />
            </If>
            <Button
              testID={"bot-worker-dispatch-" + row().id}
              variant="ghost"
              size="small"
              label={row().title || row().id}
              onPress={() => p.open(row().id)}
            />
          </If>
        )}
      </Each>
      <If when={!started && !!reply.text}>
        <Note text={reply.text ?? ""} />
      </If>
    </Actions>
  );
}

function groupWorkers(chat: ChatProps, rows: Worker[]) {
  const { t } = chat;
  const lists = [
    { label: t("需要你处理", "Needs you"), items: [] as Worker[] },
    { label: t("进行中", "In progress"), items: [] as Worker[] },
    { label: t("已结束", "Finished"), items: [] as Worker[] },
  ];
  for (const w of rows) {
    const ask = asksUser(w) || chat.team.work?.approvals?.some((a) => a.workerId === w.id);
    lists[ask ? 0 : pending(w) ? 1 : 2].items.push(w);
  }
  lists[0].items.sort((a, b) => b.updatedAt - a.updatedAt);
  lists[1].items.sort(
    (a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity) || a.updatedAt - b.updatedAt,
  );
  lists[2].items.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  return lists.filter((list) => list.items.length);
}

export function pendingWorkers(chat: ChatProps) {
  return teamRouting(chat.team)
    ? (chat.target.workers?.filter((w) => pending(w) && workerBelongsTo(chat.target, w)) ?? [])
    : [];
}

export function WorkerStatus(p: { chat: ChatProps; revealed: boolean }) {
  const rows = computed(() => pendingWorkers(p.chat));
  const first = computed(() => groupWorkers(p.chat, rows())[0]?.items[0]);
  const status = computed(() => first() && workerState(p.chat, first()!));
  return (
    <If when={!!status()}>
      <View
        testID="bot-title-workers"
        style={{ marginLeft: 8, minWidth: 0, flexShrink: 1, overflow: "hidden" }}
      >
        <Status
          tone={status()?.tone}
          label={[
            p.revealed && first()?.title,
            p.revealed && status()?.label,
            rows().length > 1 && rows().length,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      </View>
    </If>
  );
}

export function WorkerPanel(p: Props) {
  const { api, t } = p.chat;
  const live = () => p.chat.target.workers ?? [];
  const history = signal<{ rows: Worker[]; next?: Worker } | undefined>(undefined);
  const rows = computed(() => {
    const all = new Map(history()?.rows.map((w) => [w.id, w]));
    for (const worker of live()) all.set(worker.id, worker);
    return [...all.values()].filter((w) => workerBelongsTo(p.chat.target, w));
  });
  const cursor = () => (history() ? history()?.next : live().find((w) => w.hasOlder));
  const groups = computed(() => groupWorkers(p.chat, rows()));
  const loading = signal(false),
    error = signal("");
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function more() {
    const before = cursor();
    if (loading() || !before?.finishedAt) return;
    loading.set(true);
    error.set("");
    try {
      const page = await api.workerPage(p.chat.target, {
        before: { id: before.id, finishedAt: before.finishedAt },
      });
      if (!closed) history.set({ rows: [...rows(), ...page], next: page.find((w) => w.hasOlder) });
    } catch (e) {
      if (!closed) error.set(String(e));
    } finally {
      if (!closed) loading.set(false);
    }
  }
  return (
    <>
      <If when={!p.selection()}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ padding: 16, gap: 12 }}>
            <If when={!rows().length}>
              <Note text={t("暂无工作会话。", "No Worker Sessions yet.")} />
            </If>
            <Each of={groups()} key={(group) => group.label}>
              {(group) => (
                <View style={{ gap: 8 }}>
                  <Note text={group().label} />
                  <Each of={group().items} key={(w) => w.id}>
                    {(worker) => (
                      <View style={{ gap: 4 }}>
                        <Actions>
                          <WorkerFace chat={p.chat} worker={worker()} size={32} badge />
                          <Status {...workerState(p.chat, worker())} />
                          <WorkerTime worker={worker()} />
                          <Button
                            variant="ghost"
                            size="small"
                            testID={"bot-worker-" + worker().id}
                            label={worker().title}
                            onPress={() => p.selection.set(worker().id)}
                          />
                        </Actions>
                        <Note
                          text={[
                            worker().roomId &&
                              p.chat.team.bots.find((bot) => bot.id === worker().botId)?.name,
                            workerLabel(p.chat.team, worker().model, worker().effort),
                            worker().report?.summary,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        />
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
            <If when={!!cursor()}>
              <Button
                label={t("加载更多", "Load more")}
                variant="secondary"
                disabled={loading()}
                onPress={more}
              />
            </If>
            <If when={!!error()}>
              <Note error text={error()} />
            </If>
          </View>
        </Scroll>
      </If>
      <Each of={p.selection() ? [p.selection()!] : []} key={(id) => id}>
        {(id) => <WorkerDetail {...p} id={id()} listed={live().find((w) => w.id === id())} />}
      </Each>
    </>
  );
}

function WorkerTime(p: { worker: Worker }) {
  return (
    <If when={!!p.worker.startedAt}>
      <If when={p.worker.status === "running"}>
        <Elapsed since={p.worker.startedAt!} dot={false} />
      </If>
      <If when={!!p.worker.finishedAt}>
        <Note text={elapsedLabel(Math.max(1000, p.worker.finishedAt! - p.worker.startedAt!))} />
      </If>
    </If>
  );
}

function HistoryEntry(p: { chat: ChatProps; entry: ReturnType<typeof workerHistory>[number] }) {
  const { t } = p.chat;
  const expanded = signal(false);
  const toggle = () => expanded.set(!expanded());
  const tools = () => ("steps" in p.entry ? p.entry.steps : []);
  const failed = () => tools().filter((step) => step.ok === false).length;
  const line = () => ("steps" in p.entry ? undefined : p.entry);
  const text = () => line()?.note || line()?.text || "";
  const long = () =>
    line()?.role === "request" && (text().length > 280 || text().split("\n").length > 6);
  return (
    <View style={{ gap: 4 }}>
      <If when={tools().length > 3}>
        <Button
          testID="bot-worker-tools"
          variant="ghost"
          size="small"
          label={[
            expanded() ? t("收起", "Collapse") : t("展开", "Expand"),
            t(tools().length + " 个步骤", tools().length + " steps"),
            failed() > 0 && t(failed() + " 个失败", failed() + " failed"),
          ]
            .filter(Boolean)
            .join(" · ")}
          onPress={toggle}
        />
      </If>
      <Each of={tools().length <= 3 || expanded() ? tools() : []}>
        {(step) => (
          <Note
            error={step().ok === false}
            text={[
              step().note ?? [step().text, step().target].filter(Boolean).join(" · "),
              step().ok === false && t("失败", "Failed"),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
      </Each>
      <If when={line()?.role === "answer"}>
        <Markdown md={text()} id="worker-answer" />
      </If>
      <If when={!!line() && line()?.role !== "answer"}>
        <Note
          error={line()?.ok === false}
          text={[
            line()?.role === "unapplied" && t("未发送", "Not sent"),
            long() && !expanded()
              ? text().split("\n").slice(0, 6).join("\n").slice(0, 280) + "…"
              : text(),
            line()?.target,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <If when={long()}>
          <Button
            variant="ghost"
            size="small"
            label={expanded() ? t("收起", "Collapse") : t("展开", "Expand")}
            onPress={toggle}
          />
        </If>
      </If>
    </View>
  );
}

function WorkerDetail(p: Props & { id: string; listed?: Worker }) {
  const { api, t, target, scope } = p.chat;
  const id = p.id;
  const create = id === "@new";
  const record = signal<Worker | undefined>(undefined);
  const worker = computed(() => {
    const row = p.listed ?? record();
    return row && workerBelongsTo(p.chat.target, row) ? row : undefined;
  });
  const bot = () => p.chat.team.bots.find((b) => b.id === (create ? target.id : worker()?.botId));
  const error = signal(""),
    readError = signal(""),
    busy = signal(false);
  const steps = signal<WorkerStep[]>([]);
  const choice = signal<WorkerChoice>({});
  const profiles = () => p.chat.team.prefs?.workerConfig?.profiles ?? [];
  const selected = () => workerSelection(p.chat.team, p.chat.target, choice());
  const draft = newDraft("ds-bot.worker." + JSON.stringify([scope, target.kind, target.id, id]));
  const blocked = () => busy() || p.chat.readOnly;
  const canWrite = () =>
    !p.chat.readOnly && bot()?.workMode === "router" && worker()?.status !== "stopping";
  const approval = () => p.chat.team.work?.approvals?.find((a) => a.workerId === id);
  let body: ScrollRef | undefined;
  let pinned = true;
  let closed = false,
    read = 0;
  cleanup(() => {
    closed = true;
    read++;
  });
  async function load() {
    const current = ++read;
    try {
      const row = await (p.listed ??
        api.workerPage(target, { workerId: id }).then((rows) => rows[0]));
      if (closed || current !== read || p.selection() !== id) return;
      if (!row || row.id !== id || !workerBelongsTo(p.chat.target, row))
        throw Error(t("找不到工作会话", "Worker not found"));
      record.set(row);
      const lines = await api.inspectWorker(row);
      if (
        closed ||
        current !== read ||
        p.selection() !== id ||
        !workerBelongsTo(p.chat.target, row)
      )
        return;
      steps.set(lines);
      readError.set("");
    } catch (e) {
      if (!closed && current === read) readError.set(String(e));
    }
  }
  const revision = computed(() =>
    JSON.stringify([p.listed?.updatedAt, p.listed?.revision, p.chat.team.work?.workers?.[id]]),
  );
  effect(() => {
    if (create) return;
    revision();
    void untracked(load);
  });
  let order = "",
    requestId = "";
  async function act(stop = false) {
    const row = worker();
    const text = draft.text().trim();
    if (closed || blocked() || (!stop && (!text || !canWrite()))) return;
    const key = JSON.stringify([choice(), text, row?.revision]);
    if (key !== order) {
      order = key;
      requestId = "nsh-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    }
    busy.set(true);
    error.set("");
    try {
      let started: Worker | undefined;
      if (stop && row) await api.stopWorker(row);
      else if (create) started = await api.startWorker(target.id, text, requestId, choice());
      else if (row && (await api.sendWorker(row, text, requestId)) === false)
        throw Error(t("发送失败", "Send failed"));
      if (closed || p.selection() !== id) return;
      if (!stop && draft.text().trim() === text) draft.edit("");
      order = "";
      p.chat.refresh();
      if (started) p.started(started);
      else if (!p.listed) void load();
    } catch (e) {
      if (!closed) error.set(String(e));
    } finally {
      if (!closed) busy.set(false);
    }
  }
  const back = () => p.selection.set("");
  return (
    <View style={{ flex: 1, gap: 10, padding: 12 }}>
      <Actions>
        <Button
          testID="bot-worker-back"
          variant="ghost"
          size="small"
          icon="back"
          label={t("工作会话", "Workers")}
          onPress={back}
        />
        <If when={!!worker() && pending(worker()!) && !p.chat.readOnly}>
          <Button
            testID="bot-worker-stop"
            size="small"
            variant="secondary"
            disabled={busy() || worker()?.status === "stopping"}
            label={t("停止", "Stop")}
            onPress={() => act(true)}
          />
        </If>
      </Actions>
      <Scroll
        ref={(ref) => {
          body = ref;
        }}
        style={{ flex: 1 }}
        onScroll={(e) => {
          pinned = e.offset.y + e.size.height >= e.contentSize.height - 24;
        }}
      >
        <View
          style={{ gap: 10 }}
          onLayout={() => {
            if (pinned) body?.scrollToEnd({ animated: false });
          }}
        >
          <If when={!!readError()}>
            <Note error text={readError()} />
            <Button label={t("重试", "Retry")} onPress={load} />
          </If>
          <If when={!create && !worker() && !readError()}>
            <Note text={t("加载中…", "Loading…")} />
          </If>
          <If when={!!worker()}>
            <Actions>
              <WorkerFace chat={p.chat} worker={worker()!} size={36} />
              <Note text={worker()!.title} />
              <Status {...workerState(p.chat, worker()!)} />
              <WorkerTime worker={worker()!} />
            </Actions>
            <Note
              text={[
                worker()?.roomId && bot()?.name,
                profiles().find((entry) => entry.id === worker()?.profile)?.name,
                workerLabel(p.chat.team, worker()!.model, worker()?.effort),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <Each of={workerHistory(steps(), worker()!)} key="index">
              {(entry) => <HistoryEntry chat={p.chat} entry={entry()} />}
            </Each>
            <If when={!!approval()}>
              <ApprovalCard chat={p.chat} request={approval()!} />
            </If>
            <If when={!!worker()?.report}>
              <WorkerReport chat={p.chat} worker={worker()!} detail />
            </If>
            <If when={!!worker()?.pending}>
              <Note text={t("已排队", "Queued") + " · " + worker()?.pending} />
            </If>
          </If>
        </View>
      </Scroll>
      <If when={canWrite()}>
        <If when={create}>
          <If when={profiles().length > 0}>
            <ConversationSelector
              kind="preset"
              testID="bot-worker-profile"
              zh={t("zh", "en") === "zh"}
              value={choice().profile ?? ""}
              label={
                profiles().find((entry) => entry.id === choice().profile)?.name ??
                t("工作配置", "Worker profiles")
              }
              options={[
                { id: "", label: t("默认", "Default") },
                ...profiles().map((entry) => ({
                  id: entry.id,
                  label: entry.name,
                  description: entry.description,
                })),
              ]}
              select={(profile) => choice.set(profile ? { profile } : {})}
              disabled={blocked()}
            />
          </If>
          <Models
            {...p.chat}
            testID="bot-order-model"
            allEngines
            value={selected().model}
            pick={(model) => choice.set({ model })}
            disabled={blocked()}
          />
          <Thinking
            {...p.chat}
            model={selected().model}
            value={selected().effort ?? ""}
            pick={(effort) => choice.set({ ...choice(), effort: effort || null })}
            disabled={blocked()}
          />
        </If>
        <Input
          {...inputLook({ multiline: true })}
          multiline
          testID="bot-worker-message"
          submitBehavior={
            platform.desktop && p.chat.store.settings().hardwareEnterSends ? "submit" : "newline"
          }
          onSubmit={() => act()}
          disabled={blocked()}
          value={draft.text()}
          placeholder={
            create
              ? t("需要完成什么？", "What should be done?")
              : worker() && asksUser(worker()!)
                ? t("回复", "Reply")
                : t("后续消息", "Follow-up message")
          }
          onChange={(e) => draft.edit(e.value)}
        />
        <Button
          testID="bot-worker-send"
          label={
            error()
              ? t("重试", "Retry")
              : create
                ? t("启动工作会话", "Start Worker Session")
                : t("发送", "Send")
          }
          disabled={blocked() || !draft.text().trim()}
          onPress={() => act()}
        />
      </If>
      <If when={!!error()}>
        <Note error text={error()} />
      </If>
    </View>
  );
}
