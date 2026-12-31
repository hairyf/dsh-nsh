import { cleanup, computed, linkedSignal, signal } from "nsh";
import type { ChatProps } from "../contracts";
import type { Page } from "../../shared/api";
import type { ComposerEditor } from "../../../../../client/inject/actions";

// Only the conversation owns the draft, including its restoration and send journal.
export type LiveDraft = ComposerEditor & {
  page(): Page | undefined;
  opened: ReturnType<typeof createOpen>;
};
function createOpen(chat: ChatProps, owner: LiveDraft["owner"]) {
  const identity = computed(() =>
    JSON.stringify([
      chat.scope,
      owner(),
      chat.store.runtime?.().dshPid,
      chat.store.engineReady?.(),
      chat.suspended?.(),
      chat.readOnly,
    ]),
  );
  return linkedSignal(() => {
    identity();
    return false;
  });
}
const editors = new WeakMap<ChatProps, ReturnType<typeof createEditor>>();
const createEditor = () => signal<LiveDraft | undefined>(undefined);
export function liveDraft(chat: ChatProps) {
  let editor = editors.get(chat);
  if (!editor) editors.set(chat, (editor = createEditor()));
  return editor;
}

export function bindLiveDraft(
  chat: ChatProps,
  owner: LiveDraft["owner"],
  value: LiveDraft["value"],
  change: LiveDraft["change"],
  blocked: LiveDraft["blocked"],
  page: LiveDraft["page"],
) {
  const ref = liveDraft(chat);
  const editor = {
    testID: "bot-live",
    owner,
    value,
    change,
    blocked,
    page,
    opened: createOpen(chat, owner),
  };
  ref.set(editor);
  cleanup(() => {
    if (ref() === editor) ref.set(undefined);
  });
  return editor;
}
