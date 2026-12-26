import { mount, Text, View } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { TranscriptItem } from "../../shared/domain-types";
import { Palette } from "../ui/palette";
import { MessageActions } from "../features/chat/message-actions";

// Local snapshots only. No runtime start, prompt dispatch or persisted change.
mount(() => {
  const backend = new Backend();
  const snapshot = JSON.parse(backend.bootstrapJson());
  Object.assign(snapshot.settings, { lang: "zh-CN", transcriptView: "compact", turnUsageRow: true });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot), dispatch: () => JSON.stringify({ ok:true, value:null }),
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  const message = (turn: number, seq: number, text: string, extra: Partial<TranscriptItem>): TranscriptItem => ({
    id: `msg-${seq}`, seq, turn, role: "assistant", text, streaming: false, interrupted: false, isFinalAnswer: false,
    feedbackMessageId:null, requestId:null, forkAtSeq:null, feedback:null, timestamp:Date.now(), model:null,
    reasoning:null, reasoningTranslated:null, reasoningTokens:null, tools:[], attachments:[], dshUiBlocks:[], dshAppBlocks:[],
    inputTokens:0, outputTokens:0, cacheReadTokens:0, durationMs:1500, versionIndex:1, versionCount:1, ...extra,
  });
  const item = message(1, 1, "Reply", {inputTokens:123, outputTokens:45});
  const share = () => {
    store.sharePayload.set("# Heading\n\n" + "**Paragraph**\n\n".repeat(30) + "## Finish");
    store.overlay.set("share");
  };
  return <View style={{padding:20,gap:16}}>
    <MessageActions store={store} item={() => item} compact={false}/>
    <View testID="verbose" onPress={() => store.verboseTranscript.set(true)}><Text>Verbose</Text></View>
    <View testID="preview" onPress={share}><Text>Preview</Text></View>
    <Palette store={store} close={() => store.overlay.set(null)}/>
  </View>;
});
