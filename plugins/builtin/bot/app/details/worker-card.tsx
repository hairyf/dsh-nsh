// Adapted from DS Bot a6b1ddc worker-result.js and worker-model.js (Apache-2.0).
import { cleanup, signal, View } from "nsh";
import { Input } from "nsh/base";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import {
  Button,
  Card,
  inputLook,
  Status,
  type Tone,
} from "../../../../../client/components/gallery-ui";
import { Markdown } from "../../../../../client/components/longbridge/gallery-markdown";
import { knownFailure } from "../../notice/i18n";
import { workPhrase } from "../../notice/phrases";
import { asksUser, type Worker } from "../../shared/worker";
import { Avatar } from "../avatar/avatar";
import type { ChatProps } from "../contracts";
import { withLocale } from "../conversation/conversation-text";
import { newDraft } from "../conversation/reply-draft";
import { WorkerFiles } from "./worker-files";

type Props = { chat: ChatProps; worker: Worker };

export function workerState(chat: ChatProps, w: Worker): { tone: Tone; label: string } {
  const { t } = chat;
  if (chat.team.work?.approvals?.some((a) => a.workerId === w.id))
    return { tone: "warn", label: t("等待批准", "Waiting for approval") };
  if (asksUser(w)) return { tone: "warn", label: t("等待回复", "Waiting for your answer") };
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

export function WorkerFace(p: Props & { size: number; badge?: boolean }) {
  const tone = () => workerState(p.chat, p.worker).tone;
  return (
    <If when={!!p.worker.look}>
      <Avatar
        target={{
          kind: "bot",
          id: p.worker.id,
          name: p.worker.title,
          avatar: p.worker.look,
          color: p.worker.look?.color,
        }}
        main={false}
        live={false}
        size={p.size}
        badge={p.badge ?? false}
        state={
          tone() === "accent"
            ? "working"
            : tone() === "warn"
              ? "alert"
              : tone() === "danger"
                ? "failed"
                : "idle"
        }
      />
    </If>
  );
}

export function WorkerReport(p: Props & { detail?: boolean }) {
  const { t } = p.chat;
  function summary() {
    const text = p.worker.report?.summary ?? "";
    return p.worker.status === "failed"
      ? withLocale(t("zh", "en") === "zh" ? "zh" : "en", () => knownFailure(text) ?? text)
      : text;
  }
  return (
    <View style={{ gap: 6 }}>
      <Markdown md={summary()} id={"worker-report-" + p.worker.id} />
      <If when={!!p.worker.report?.gap}>
        <Note text={p.worker.report!.gap!} />
      </If>
      <If when={!!p.worker.report?.artifacts}>
        <WorkerFiles chat={p.chat} worker={p.worker} />
      </If>
      <If when={p.detail && !!p.worker.report?.verification}>
        <Note text={t("验证", "Verification") + " · " + p.worker.report!.verification} />
      </If>
    </View>
  );
}

function WorkerAnswer(p: Props) {
  const { scope, target, api, t } = p.chat;
  const { id, revision } = p.worker;
  const draft = newDraft(
    "ds-bot.question." + JSON.stringify([scope, target.kind, target.id, id, revision]),
  );
  const error = signal(""),
    busy = signal(false),
    sent = signal(false);
  const disabled = () =>
    p.chat.readOnly || busy() || sent() || p.worker.revision !== revision || !asksUser(p.worker);
  let previous = "",
    requestId = "",
    closed = false;
  cleanup(() => {
    closed = true;
  });
  async function submit() {
    const text = draft.text().trim();
    if (closed || disabled() || !text) return;
    if (text !== previous) {
      previous = text;
      requestId = "nsh-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    }
    busy.set(true);
    error.set("");
    try {
      const result = await api.sendWorker(p.worker, text, requestId);
      if (result === false) throw Error(t("发送失败", "Send failed"));
      if (closed) return;
      sent.set(true);
      draft.edit("");
      p.chat.refresh();
    } catch (reason) {
      if (!closed) error.set(String(reason));
    } finally {
      if (!closed) busy.set(false);
    }
  }
  return (
    <If when={!p.chat.readOnly}>
      <If when={!!p.worker.pending}>
        <Note text={t("已排队", "Queued") + " · " + p.worker.pending} />
      </If>
      <Actions>
        <View style={{ flex: 1, minWidth: 120 }}>
          <Input
            {...inputLook()}
            testID={"bot-worker-reply-" + id}
            disabled={disabled()}
            value={draft.text()}
            placeholder={t("回复工作会话", "Reply to Worker")}
            submitBehavior="submit"
            onSubmit={submit}
            onChange={(e) => {
              draft.edit(e.value);
              error.set("");
            }}
          />
        </View>
        <Button
          testID={"bot-worker-answer-" + id}
          size="small"
          disabled={disabled() || !draft.text().trim()}
          label={sent() ? t("已发送", "Sent") : error() ? t("重试", "Retry") : t("发送", "Send")}
          onPress={submit}
        />
      </Actions>
      <If when={!!error()}>
        <Note text={error()} error />
      </If>
    </If>
  );
}

export function WorkerCard(p: Props & { open: (id: string) => void }) {
  const ask = () => asksUser(p.worker);
  return (
    <View testID={"bot-worker-card-" + p.worker.id}>
      <Card title={ask() ? p.worker.report?.summary : undefined}>
        <Actions>
          <WorkerFace chat={p.chat} worker={p.worker} size={ask() ? 36 : 22} />
          <Button
            testID={"bot-worker-open-" + p.worker.id}
            label={p.worker.title}
            size="small"
            variant="ghost"
            onPress={() => p.open(p.worker.id)}
          />
          <Status {...workerState(p.chat, p.worker)} />
        </Actions>
        <If when={ask()}>
          <If when={!!p.worker.report?.gap}>
            <Note text={p.worker.report!.gap!} />
          </If>
          <WorkerAnswer chat={p.chat} worker={p.worker} />
        </If>
        <If when={!ask()}>
          <WorkerReport chat={p.chat} worker={p.worker} />
        </If>
      </Card>
    </View>
  );
}
