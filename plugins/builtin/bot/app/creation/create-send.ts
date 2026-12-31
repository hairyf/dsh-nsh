// DS-Bot e818174f1: client/new-chat.js, paste-card.js, send-request.js.
import type { botApi } from "../../shared/api";
type Api = Pick<ReturnType<typeof botApi>, "send" | "createDraft">;
type Draft = { current: { sessionId: string; text: string; requestId: string } | null };
export const PASTE_LIMIT = 1500;

// The kept text of a paste that is long enough to fold, else null.
export const foldPastedText = (text: string) =>
  typeof text === "string" && text.length > PASTE_LIMIT ? text : null;

export function newSendRequestId() {
  return `send-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function sendDraft(send: Api["send"], draft: Draft, sessionId: string, text: string) {
  const previous = draft.current;
  const request =
    previous?.sessionId === sessionId && previous.text === text
      ? previous
      : { sessionId, text, requestId: newSendRequestId() };
  draft.current = request;
  await send(sessionId, text, request.requestId);
  if (draft.current === request) draft.current = null;
}

export function groupSender(actions: Api) {
  const pendingRoom: { current: { key: string; room: { id: string } } | null } = { current: null };
  const pendingSend: Draft = { current: null };
  const roomFor = async (
    members: string[],
    options: { admin: string; sectionId?: string; greet?: boolean },
  ) => {
    const key = JSON.stringify([members, options]);
    if (pendingRoom.current?.key === key) return pendingRoom.current.room;
    const room = await actions.createDraft({ members, ...options });
    pendingRoom.current = { key, room };
    return room;
  };

  return {
    roomFor,
    send: (id: string, text: string) => sendDraft(actions.send, pendingSend, id, text),
    clear: () => {
      pendingSend.current = null;
    },
  };
}
