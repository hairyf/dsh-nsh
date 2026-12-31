import type { DshStore } from "../../../shared/app-store";
import type { UserQuestionRequest } from "../../../shared/contracts/models";
import { notificationEnabled } from "../../../shared/notification-settings";
import type { NotificationEvent } from "../session-notifications";
import { approvalText, snippet } from "./chat_alerts";

export type Action = { id: string; label: string; placeholder?: string };
export type Interactive = NotificationEvent & { actions: Action[] };

function canReply(request: UserQuestionRequest) {
  return (
    !request.intent &&
    request.questions?.length &&
    request.questions.every((q) => q.id && !q.hideCustomInput && !q.secret && !q.intent)
  );
}

// System actions carry only an opaque, single-use key. A launch URL can
// navigate, but can never supply the request or decision to a responder.
export function responses(
  store: DshStore,
  token: () => string,
  show: (notice: Interactive) => boolean,
  open: (event: NotificationEvent) => void,
  allow: (id: string) => boolean,
) {
  const pending = new Map<string, { valid: () => boolean; run: (text: string) => void }>();
  const busy = new Set<string>();
  const register = (id: string, valid: () => boolean, run: (text: string) => void) => {
    pending.set(id, { valid, run });
    if (pending.size > 128) pending.delete(pending.keys().next().value!);
  };
  function prepare(event: NotificationEvent, live = false): Interactive {
    const plain = { ...event, actions: [] };
    const { target, requestId, kind } = event;
    const sessionId = target.path[0];
    if (!requestId || target.mode !== "classic" || (kind !== "approval" && kind !== "question"))
      return plain;
    const requests = () =>
      kind === "approval" ? store.transcript().approvals : store.transcript().questions;
    const request = requests().find(
      (item) => item.sessionId === sessionId && item.eventId === requestId,
    );
    if (!request?.clientId) return plain;
    const { clientId, eventId } = request;
    const identity = JSON.stringify([target.owner, sessionId, clientId, eventId]);
    const valid = () =>
      store.deviceScope() === target.owner &&
      store.engineReady() &&
      notificationEnabled(store.settings(), kind) &&
      (!live || notificationEnabled(store.settings(), "live")) &&
      allow(sessionId) &&
      store.transcript().sessionId === sessionId &&
      requests().some(
        (item) =>
          item.sessionId === sessionId && item.eventId === eventId && item.clientId === clientId,
      );
    const zh = store.settings().lang === "zh-CN";
    const preview = notificationEnabled(store.settings(), "preview", false);
    const submit = async (payload: Record<string, unknown>) => {
      if (!valid() || busy.has(identity)) return;
      busy.add(identity);
      try {
        const method = kind === "approval" ? "approvals/respond" : "questions/respond";
        const receipt = await store.callAsync<{ ok: boolean; eventId: string }>(method, {
          sessionId,
          clientId,
          eventId,
          ...payload,
        });
        if (store.deviceScope() !== target.owner || !store.engineReady()) return;
        if (receipt?.ok && receipt.eventId === eventId) {
          if (store.transcript().sessionId === sessionId) store.refreshActiveTranscript();
        } else if (valid()) open(event);
      } finally {
        busy.delete(identity);
      }
    };
    if ("toolName" in request) {
      const key = "dsh-action:" + token();
      const actions = (["allowed-once", "rejected"] as const).map((decision, index) => {
        const id = key + ":" + decision;
        register(id, valid, () => {
          pending.delete(key + ":allowed-once");
          pending.delete(key + ":rejected");
          void submit({ decision });
        });
        return { id, label: (zh ? ["允许本次", "拒绝"] : ["Allow once", "Reject"])[index] };
      });
      const body = approvalText(request.toolName, preview ? request.reason : "", zh);
      return { ...event, actions, body };
    }
    if (live || !canReply(request)) return plain;
    const answers: { id: string; selected: string[]; custom: string }[] = [];
    function step(): Interactive {
      const index = answers.length;
      const questions = (request as UserQuestionRequest).questions;
      const question = questions[index];
      const id = "dsh-action:" + token();
      register(id, valid, (text) => {
        if (!text.trim()) return open(event);
        answers.push({ id: question.id, selected: [], custom: text.trim() });
        if (answers.length === questions.length) void submit({ answers });
        else if (!show(step())) open(event);
      });
      const position =
        questions.length > 1 ? String(index + 1) + "/" + questions.length + " · " : "";
      const body =
        position +
        (preview ? snippet(question.question || question.header) || event.body : event.body);
      return {
        ...event,
        body,
        actions: [
          {
            id,
            label: zh ? "回复" : "Reply",
            placeholder: zh ? "输入回复内容" : "Type your reply",
          },
        ],
      };
    }
    return step();
  }
  function action(id: string, input = "") {
    const item = pending.get(id);
    if (!item) return false;
    pending.delete(id);
    if (item.valid()) item.run(input);
    return true;
  }
  function stop(sessionId: string, valid: () => boolean) {
    const id = "dsh-action:" + token();
    register(id, valid, () => {
      void store.callAsync("sessions/cancel", { sessionId });
    });
    return id;
  }
  return {
    prepare,
    action,
    stop,
    clear: () => pending.clear(),
    prune() {
      for (const [key, item] of pending) if (!item.valid()) pending.delete(key);
    },
  };
}
