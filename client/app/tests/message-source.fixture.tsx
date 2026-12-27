import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { TranscriptItem } from "../../shared/domain-types";
import { MessageList, type MessageSource } from "../features/chat/message-list";

mount(() => {
  const store = createDshStore(new Backend());
  const item = (id: string): TranscriptItem => ({
    id, seq: 1, turn: 1, role: "user", text: id, streaming: false, interrupted: false, isFinalAnswer: false,
    feedbackMessageId: null, requestId: null, forkAtSeq: null, feedback: null, timestamp: 0, model: null,
    reasoning: null, reasoningTranslated: null, reasoningTokens: null, tools: [], attachments: [], dshUiBlocks: [],
    dshAppBlocks: [], inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: 0, versionIndex: 1, versionCount: 1,
  });
  const stage = signal(0);
  const history = signal(false);
  const reveal = signal<{ key: string } | undefined>(undefined);
  const source: MessageSource = {
    sessionId: () => "independent", alignment: "top", reveal,
    loading: () => false, error: () => "", waiting: () => false, retry: () => {},
    rows: () => [
      { key: "first", kind: stage() === 2 ? "notice" : "user", stable: false, item: item(stage() ? "updated" : "original") },
      { key: "second", kind: "user", stable: true, item: item("standard") },
      { key: "third", kind: "notice", stable: true, item: item("notice") },
      ...Array.from({ length: history() ? 40 : 0 }, (_, i) => ({
        key: `later-${i}`, kind: "notice" as const, stable: true, item: item(`later-${i}`),
      })),
    ],
    speaker: row => ({ name: `speaker-${row.key}` }),
    renderNotice: key => <Text>{`notice-${key}`}</Text>,
    renderRow: row => {
      if (row().kind !== "user" || row().key !== "first") return;
      const text = () => {
        const current = row();
        return current.kind === "user" ? current.item.text : "";
      };
      return <View testID="custom"><Text>{`custom-${text()}`}</Text></View>;
    },
  };
  return <View style={{ flex: 1 }}>
    <MessageList store={store} source={source} compact={false} renderRowExtra={row => <Text>{`extra-${row().key}`}</Text>} />
    <Button testID="advance" onPress={() => stage.update(n => n + 1)}>Advance</Button>
    <Button testID="append" onPress={() => history.set(true)}>Append</Button>
    <Button testID="reveal" onPress={() => reveal.set({ key: "first" })}>Reveal</Button>
  </View>;
});
