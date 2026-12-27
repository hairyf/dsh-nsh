import { mount } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { TranscriptItem } from "../shared/domain-types";
import { TranscriptRow } from "./messages/transcript-row";

const store = {
  settings: () => ({ lang: "en", smoothStreaming: false }),
  activeSessionId: () => "test",
  overlay: () => null,
  verboseTranscript: () => false,
} as unknown as DshStore;
const item = {
  role: "assistant",
  model: "mock",
  streaming: false,
  attachments: [],
  dshUiBlocks: [],
  dshAppBlocks: [],
  text:
    "[nul](<C:/Users/A B/nul>) **empty**\n\n[Issue](https://example.org/t?x=" +
    "%20".repeat(500) +
    "%E\n\n[Open](https://example.org/a(b)?x=" +
    "a".repeat(1300) +
    ")",
} as unknown as TranscriptItem;
mount(() => (
  <TranscriptRow
    entry={() => ({ kind: "content", id: "test", seq: 1, item })}
    store={store}
    columns={() => 80}
    isExpanded={() => false}
    toggle={() => {}}
    failureHint={() => false}
    onTrajectory={() => {}}
  />
));
