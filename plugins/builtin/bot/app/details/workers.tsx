// Adapted from DS Bot a6b1ddc client/worker-view.js and worker-dispatch.js (Apache-2.0).
import { cleanup, computed, effect, Scroll, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import { Button, Status, inputLook, type Tone } from "../../../../../client/components/gallery-ui";
import { workPhrase } from "../../notice/phrases";
import { withLocale } from "../conversation/conversation-text";
import { ConversationSelector } from "../../../../../client/app/ui/palette";
import type { Message } from "../../shared/api";
import {
  teamRouting,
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

type Props = { chat: ChatProps; selection: DetailsProps["worker"] };
const waiting = (w: Worker) => w.status === "needs_input" || w.status === "blocked";
const pending = (w: Worker) =>
  waiting(w) || ["queued", "starting", "running", "stopping"].includes(w.status);
function state(chat: ChatProps, w: Worker): { tone: Tone; label: string } {
  const { t } = chat;
  if (chat.team.work?.approvals?.some((a) => a.workerId === w.id))
    return { tone: "warn", label: t("等待批准", "Waiting for approval") };
  if (waiting(w) && !w.report?.askRouter)
    return { tone: "warn", label: t("等待回复", "Waiting for your answer") };
  switch (w.status) {
    case "queued":
      return { tone: "neutral", label: t("已排队", "Queued") };
    case "running":
    case "starting": {
      const doing = chat.team.work?.workers?.[w.id];
      const label = doing
        ? withLocale(t("zh", "en") === "zh" ? "zh" : "en", () => workPhrase(doing)) + "…"
        : t("执行中", "Working");
      return { tone: "accent", label };
    }
    case "stopping":
      return { tone: "neutral", label: t("正在停止", "Stopping…") };
    case "stopped":
      return { tone: "neutral", label: t("已停止", "Stopped") };
    case "failed":
      return { tone: "danger", label: t("失败", "Failed") };
    case "partial":
      return { tone: "warn", label: t("部分结果", "Partial result") };
    case "needs_verification":
      return { tone: "warn", label: t("待验证", "Check required") };
    case "completed":
    case "reported":
      return { tone: "up", label: t("已完成", "Completed") };
    default:
      return { tone: "neutral", label: t("受阻", "Blocked") };
  }
}

export function WorkerDispatch(p: { chat: ChatProps; item: Message; open: (id: string) => void }) {
  const { t } = p.chat;
  const reply = p.item.reply ?? p.item;
  const started = p.item.reply?.workers;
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
          <Button
            testID={"bot-worker-dispatch-" + row().id}
            variant="ghost"
            size="small"
            label={row().title || row().id}
            onPress={() => p.open(row().id)}
          />
        )}
      </Each>
      <If when={!started && !!reply.text}>
        <Note text={reply.text ?? ""} />
      </If>
    </Actions>
  );
}

function belongsTo(chat: ChatProps, w: Worker) {
  const { target } = chat;
  return target.kind === "room"
    ? w.roomId === target.id && target.members?.includes(w.botId)
    : !w.roomId && w.botId === target.id;
}

function groupWorkers(chat: ChatProps, rows: Worker[]) {
  const { t } = chat;
  const lists = [
    { label: t("需要你处理", "Needs you"), items: [] as Worker[] },
    { label: t("进行中", "In progress"), items: [] as Worker[] },
    { label: t("已结束", "Finished"), items: [] as Worker[] },
  ];
  for (const w of rows) {
    const ask =
      (waiting(w) && !w.report?.askRouter) ||
      chat.team.work?.approvals?.some((a) => a.workerId === w.id);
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
    ? (chat.target.workers?.filter((w) => pending(w) && belongsTo(chat, w)) ?? [])
    : [];
}

export function WorkerStatus(p: { chat: ChatProps; revealed: boolean }) {
  const rows = computed(() => pendingWorkers(p.chat));
  const first = computed(() => groupWorkers(p.chat, rows())[0]?.items[0]);
  const status = computed(() => first() && state(p.chat, first()!));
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
    return [...all.values()].filter((w) => belongsTo(p.chat, w));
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
                          <Status {...state(p.chat, worker())} />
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

function WorkerDetail(p: Props & { id: string; listed?: Worker }) {
  const { api, t, target, scope } = p.chat;
  const id = p.id;
  const create = id === "@new";
  const record = signal<Worker | undefined>(undefined);
  const worker = computed(() => {
    const row = p.listed ?? record();
    return row && belongsTo(p.chat, row) ? row : undefined;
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
      if (!row || row.id !== id || !belongsTo(p.chat, row))
        throw Error(t("找不到工作会话", "Worker not found"));
      record.set(row);
      const lines = await api.inspectWorker(row);
      if (closed || current !== read || p.selection() !== id || !belongsTo(p.chat, row)) return;
      const last = lines.at(-1);
      steps.set(
        last?.role === "answer" && row.report?.summary.includes(last.text)
          ? lines.slice(0, -1)
          : lines,
      );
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
      else if (row) await api.sendWorker(row, text, requestId);
      if (closed || p.selection() !== id) return;
      if (!stop && draft.text().trim() === text) draft.edit("");
      order = "";
      p.chat.refresh();
      if (started) p.selection.set(started.id);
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
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 10 }}>
          <If when={!!readError()}>
            <Note error text={readError()} />
            <Button label={t("重试", "Retry")} onPress={load} />
          </If>
          <If when={!create && !worker() && !readError()}>
            <Note text={t("加载中…", "Loading…")} />
          </If>
          <If when={!!worker()}>
            <Note text={worker()!.title} />
            <Status {...state(p.chat, worker()!)} />
            <Note
              text={[
                worker()?.roomId && bot()?.name,
                profiles().find((entry) => entry.id === worker()?.profile)?.name,
                workerLabel(p.chat.team, worker()!.model, worker()?.effort),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <Each of={steps()}>
              {(step) => (
                <Note
                  error={step().ok === false}
                  text={[
                    step().role === "unapplied" && t("未发送", "Not sent"),
                    step().note ?? step().text,
                    step().target,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
              )}
            </Each>
            <If when={!!approval()}>
              <ApprovalCard chat={p.chat} request={approval()!} />
            </If>
            <If when={!!worker()?.report}>
              <Note
                text={[
                  worker()?.report?.summary,
                  worker()?.report?.gap,
                  worker()?.report?.artifacts,
                  worker()?.report?.verification,
                ]
                  .filter(Boolean)
                  .join("\n")}
              />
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
          disabled={blocked()}
          value={draft.text()}
          placeholder={
            create
              ? t("需要完成什么？", "What should be done?")
              : t("后续消息", "Follow-up message")
          }
          onChange={(e) => draft.edit(e.value)}
        />
        <Button
          testID="bot-worker-send"
          label={create ? t("启动工作会话", "Start Worker Session") : t("发送", "Send")}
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
