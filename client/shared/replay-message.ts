import type { TranscriptItem } from "./domain-types";

type MessageKey = Pick<TranscriptItem, "id" | "seq" | "role" | "versionIndex">;

// Only the server's replay may supply text. Never fall back to the live message.
export function sharedMessageText(
  replay: { sessionId: string; items: readonly (MessageKey & { text: string })[] },
  sessionId: string,
  key: MessageKey,
): string | null {
  if (!sessionId || replay.sessionId !== sessionId) return null;
  const message = replay.items.find(m => m.id === key.id && m.seq === key.seq
    && m.role === key.role && m.versionIndex === key.versionIndex);
  return message?.text.trim() ? message.text : null;
}
