import { mount, signal, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import type { TranscriptItem } from "../../shared/domain-types";
import { MessageList, type MessageSource } from "../features/chat/message-list";

mount(() => {
  const smooth = signal(true);
  const store = {
    settings: () => ({ mathRendering: "render", smoothStreaming: smooth(), lang: "zh-CN" }),
  } as DshStore;
  const sessionId = signal("one");
  type Message = TranscriptItem & { rowKey?: string };
  const item = signal<Message>({
    id: "live-1",
    seq: 0,
    turn: 1,
    role: "assistant",
    text: "",
    streaming: true,
    interrupted: false,
    isFinalAnswer: false,
    feedbackMessageId: null,
    requestId: null,
    forkAtSeq: null,
    feedback: null,
    timestamp: 0,
    model: null,
    reasoning: null,
    reasoningTranslated: null,
    reasoningTokens: null,
    tools: [],
    attachments: [],
    dshUiBlocks: [],
    dshAppBlocks: [],
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    durationMs: 0,
    versionIndex: 1,
    versionCount: 1,
  });
  const replace = (patch: Partial<Message>) => item.update((prev) => ({ ...prev, ...patch }));
  const append = (text: string) => replace({ text: item().text + text });
  const source: MessageSource = {
    sessionId,
    alignment: "top",
    loading: () => false,
    error: () => "",
    waiting: () => false,
    retry: () => {},
    rows: () => [
      {
        key: item().rowKey ?? item().id,
        kind: "assistant",
        stable: !item().streaming,
        showActions: false,
        item: item(),
      },
    ],
  };
  return (
    <View style={{ flex: 1 }}>
      <MessageList store={store} source={source} compact={windowSize().width < 600} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        <Button testID="disable" onPress={() => smooth.update((value) => !value)}>
          Toggle
        </Button>
        <Button testID="join" onPress={() => append("\u200D💻")}>
          Join
        </Button>
        <Button testID="paragraph" onPress={() => append("\n\n字")}>
          Paragraph
        </Button>
        <Button testID="ink" onPress={() => append("墨")}>
          Ink
        </Button>
        <Button testID="emoji" onPress={() => append("👩🏽‍💻")}>
          Emoji
        </Button>
        <Button testID="start" onPress={() => replace({ text: "答".repeat(128) })}>
          Start
        </Button>
        <Button testID="more" onPress={() => append("\n\n" + "续".repeat(128))}>
          More
        </Button>
        <Button
          testID="finish"
          onPress={() => replace({ streaming: false, id: "msg-1", rowKey: "live-1", seq: 1 })}
        >
          End
        </Button>
        <Button testID="stop" onPress={() => replace({ streaming: false, interrupted: true })}>
          Stop
        </Button>
        <Button
          testID="switch"
          onPress={() => {
            sessionId.set("two");
            replace({ text: "New session", streaming: false });
          }}
        >
          Session
        </Button>
        <Button
          testID="long"
          onPress={() =>
            replace({
              text: Array.from({ length: 60 }, (_, i) => `Paragraph ${i} of the reply.`).join(
                "\n\n",
              ),
            })
          }
        >
          Long
        </Button>
        <Button testID="prose" onPress={() => replace({ text: "First **line**" })}>
          Prose
        </Button>
        <Button testID="link" onPress={() => append("\n[link](https://example.org/test)")}>
          Link
        </Button>
        <Button testID="next" onPress={() => append("\n\n[unsafe](file:///test)")}>
          New
        </Button>
        <Button
          testID="web"
          onPress={() => replace({ text: "[valid](https://example.org/path?x=1)" })}
        >
          Web
        </Button>
        <Button
          testID="cut"
          onPress={() => append("\n\n[cut](https://example.org/" + "x".repeat(160))}
        >
          Cut
        </Button>
        <Button
          testID="next-line"
          onPress={() => append("\n下一行\n\n[web-tail](https://example.org/tail)")}
        >
          Tail
        </Button>
        <Button
          testID="mixed"
          onPress={() =>
            append(
              "\n- one\n- two\n\n## 标题\n\n> quote\n\n```ts\nlet x = 1;\n\nx++;\n```\n\n| a | b |\n| --- | --- |\n| x | y |\n\nlast",
            )
          }
        >
          Mixed
        </Button>
        <Button testID="math" onPress={() => append("\n\n[math](https://example.org/eq) $x$")}>
          Math
        </Button>
        <Button
          testID="history"
          onPress={() => replace({ streaming: false, id: "other", rowKey: "other", seq: 2 })}
        >
          History
        </Button>
      </View>
    </View>
  );
});
