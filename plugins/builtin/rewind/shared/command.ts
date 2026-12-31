import type { TranscriptState } from "../../../../client/shared/contracts/models";

export const rewindCommand = {
  name: "rewind",
  label: "撤回",
  descriptionZh: "撤回消息或插话，可同时恢复文件",
  descriptionEn: "Rewind messages or queued prompts, optionally restoring files",
  shortcut: ["Press Esc again to rewind", "再按一次 Esc 选择要撤回的消息"],
  onboarding: ["Rewind messages and files", "撤回消息与恢复文件"],
  visible(store: { activeSessionId(): string | null; transcript(): TranscriptState }): boolean {
    return (
      !!store.activeSessionId() && store.transcript().turns.some((turn) => turn.endSeq != null)
    );
  },
} as const;
