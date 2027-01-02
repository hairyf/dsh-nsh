import { LucideIcon } from "../../../components/gallery-ui/toast-icons";
import { Button as BaseButton } from "nsh/base";
import { Slot } from "../../../inject/slots";
import { PathLabel, copyText } from "../../../components/native/path-label";
import { fileOpener } from "../../../components/file-opener";
import { previewPath } from "../../../shared/file-preview";
import { diffCounts } from "../../../shared/diff-counts";
import { Tool } from "../sessions/controls";
import { ContextSummary } from "./context-summary";
import { browserQuoteLabel, splitComments } from "./message-context";
import { viewport as windowSize } from "../../../components/native/zoom";
import {
  computed,
  effect,
  reduceMotion,
  Scroll,
  signal,
  Text,
  View,
  type JSX,
  type ViewRef,
  type ScrollRef,
} from "nsh";
import { ThoughtSummary } from "./thought-summary";
import { ChatMarkdown } from "./chat-markdown";
import { MarkdownView } from "../../../components/markdown-link";
import { FoundText, markDocument, type FindMark } from "./transcript-find";
import { alpha, colors, focusRing, Icon, menuHighlight, menuPressed, Press, Spinner, Tip, type IconName } from "../../../components/gallery-ui/index";
import { DiffViewCard } from "../../../components/native/diff-view-card";
import { DshUiCard } from "../../../components/native/dsh-ui-card";
import { ApprovalCard, QuestionCard } from "../../../components/native/interaction-cards";
import type { DshStore } from "../../../shared/app-store";
import type { DiffFileView, JsonValue, ToolCallView, TranscriptItem } from "../../../shared/domain-types";
import { elapsed, messageActionButton, MessageActions, type MessageProps } from "./message-actions";
import { splitQuote } from "../../../shared/prompt-text";
import { pendingActions } from "../../../inject/actions";
import { Attachments } from "./attachments";
import { reasoningText, workPolicy, workTitle, type Call, type ChatRow, type Process } from "./chat-rows";

function textSize(store: DshStore) {
  const size = store.settings().chatTextSize;
  return size === "compact" ? 14 : size === "large" ? 18 : 15;
}

export function UserMessage(props: MessageProps & { match?: FindMark }) {
  const { store, item } = props;
  const content = computed(() => {
    const { comments, rest } = splitComments(item().text);
    const { quote, body } = splitQuote(rest);
    return { comments, quote, body, title: browserQuoteLabel(quote) };
  });
  const zh = () => store.settings().lang === "zh-CN";
  const revealed = signal("");
  const hover = signal(false);
  const toggle = () => revealed.set(revealed() === item().id ? "" : item().id);
  return (
    <View
      testID={`app-msg-${item().id}`}
      style={{ alignItems: "flex-end", gap: 5 }}
      onMouseEnter={() => hover.set(true)}
      onMouseLeave={() => hover.set(false)}
    >
      <Slot name="conversation.chat.user.before" store={store} owner={{ item: item() }} />
      <Slot name="conversation.chat.user.images" store={store} owner={{ item: item() }}>
        <Attachments item={item} store={store} />
      </Slot>
      <If when={item().text}>
        <BaseButton style={{ maxWidth: "82%", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12, borderCurve: "continuous",
          gap: 6, backgroundColor: alpha(colors.text, 0.075) }} onPress={toggle}>
          <If when={content().comments.length > 0}>
            <ContextSummary identity={item().id} zh={zh()} comments={content().comments} />
          </If>
          <If when={content().title}>
            <ContextSummary identity={item().id} zh={zh()} title={content().title} quote={content().quote} />
          </If>
          <If when={content().quote && !content().title}>
            <View style={{ borderLeftWidth: 2, borderColor: colors.faint, paddingLeft: 10 }}>
            <Text style={{ userSelect: "text", fontSize: 14, lineHeight: 21, color: colors.muted }}><FoundText text={content().quote ?? ""} mark={props.match} /></Text>
            </View>
          </If>
          <If when={content().body}>
            <Slot
              name="conversation.user.text.node"
              store={store}
              entryKey={"text"}
              owner={{ item: item(), text: content().body }}
            >
              <Text
                style={{
                  userSelect: "text",
                  fontSize: textSize(store),
                  lineHeight: textSize(store) + 8,
                  color: colors.text,
                }}
              >
                <FoundText
                  text={content().body}
                  before={content().quote ?? ""}
                  mark={props.match}
                />
              </Text>
            </Slot>
          </If>
        </BaseButton>
      </If>
      <If when={item().text || item().attachments.length}>
        <MessageActions
          item={item}
          store={store}
          compact={props.compact}
          copyOnly={props.copyOnly}
          visible={!item().text || hover() || revealed() === item().id}
        />
        <Slot name="conversation.chat.user-actions" store={store} owner={{ item: item() }} />
      </If>
    </View>
  );
}

function Reply(props: { item: () => TranscriptItem; store: DshStore; match?: FindMark }) {
  const { store, item } = props;
  const blocks = computed(() => item().dshUiBlocks.filter((block): block is Record<string, JsonValue> =>
    block !== null && typeof block === "object" && !Array.isArray(block)));
  const visual = () => store.settings().visualReplies && blocks().length > 0;
  // The reducer supplies parsed cards alongside the original Markdown. Keep the
  // source if a malformed fence meant that only some of the cards were parsed.
  const animate = computed(
    () => !item().interrupted && !visual() && store.settings().smoothStreaming,
  );
  const markdown = computed(() => {
    const source = item().text;
    if (!visual()) return source;
    const fences = /^[ \t]*```dsh-ui[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*\r?$/gm;
    return source.match(fences)?.length === blocks().length ? source.replace(fences, "").trim() : source;
  });
  return (
    <View style={{ gap: 10 }}>
      <If when={markdown()}>
        <If
          when={!!props.match}
          else={
            <Slot
              name="conversation.chat.markdown.fence"
              store={store}
              entryKey={markdown().match(/^[~`]{3,}([^\s]*)/m)?.[1]}
              owner={{ item: item(), text: markdown() }}
            >
              <ChatMarkdown
                store={store}
                text={markdown()}
                streaming={item().streaming}
                animate={item().streaming && animate()}
              />
            </Slot>
          }
        >
          <MarkdownView
            files={fileOpener(store)}
            selectable
            markdown={markdown()}
            options={{ html: false }}
            styles={{
              root: { fontSize: textSize(store), lineHeight: 28, color: colors.text },
              link: { color: colors.accent },
            }}
            decorate={(document) => {
              if (props.match) markDocument(document, props.match);
            }}
          />
        </If>
      </If>
      <If when={visual()}>
        <Each of={blocks()} key="index">{block => <DshUiCard store={store} block={block} />}</Each>
      </If>
      <Slot name="conversation.chat.message.images" store={store} owner={{ item: item() }}>
        <Attachments item={item} store={store} />
      </Slot>
    </View>
  );
}

function ToolStep(props: { tool: () => ToolCallView; store: DshStore }) {
  const { tool, store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const selected = signal<boolean | null>(null);
  const open = () => selected() ?? (tool().status === "error" || store.verboseTranscript() || workPolicy(store.settings()).programCallsOpen ||
    (!store.settings().foldTerminalCommand && ["bash", "shell", "run_command"].includes(tool().name)));
  const details = () => [tool().argsPreview, tool().outputPreview].filter(Boolean).join("\n\n");
  const expandable = () => !!tool().argsPreview || !!tool().outputPreview || tool().diff.length > 0;
  const title = () => {
    const { name, summary, metadata } = tool();
    const args = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {};
    const action = toolAction(name, zh());
    const detail = args.file_path ?? args.path ?? args.pattern ?? args.description ?? args.command ?? args.query;
    return action && typeof detail === "string" ? `${action}  ·  ${detail}` : summary || action || name;
  };
  return (
    <View style={{ gap: 4 }}>
      <Press onPress={expandable() ? () => selected.set(!open()) : undefined} accessibilityLabel={title()} accessibilityState={{ selected: open() }}>
        <View style={{ minHeight: props.store.settings().transcriptView === "verbose" ? 32 : 26, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <If when={tool().status === "running"} else={<Icon name={tool().status === "error" ? "close" : workIcon(tool().name)} size={14} tint={colors.muted} />}>
            <Spinner size={13} tint={colors.muted} />
          </If>
          <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: open() ? colors.text : colors.muted, numberOfLines: 1 }}>{title()}</Text>
          <If when={tool().status === "error"}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{zh() ? "失败" : "Failed"}</Text>
          </If>
          <If when={tool().durationMs}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{elapsed(tool().durationMs!, zh())}</Text>
          </If>
          <If when={expandable()}>
            <Icon name={open() ? "chevron-down" : "chevron"} size={16} tint={colors.muted} />
          </If>
        </View>
      </Press>
      <If when={open() && (!!tool().argsPreview || !!tool().outputPreview)}>
        <Text style={{ userSelect: "text", fontSize: 13, lineHeight: 20, fontFamily: "monospace", color: colors.muted }}>{details()}</Text>
      </If>
      <If when={open() && tool().diff.length > 0}>
        <DiffViewCard files={() => tool().diff} layout={() => store.settings().diffLayout} />
      </If>
    </View>
  );
}

function ChangedFiles(props: { store: DshStore; files: () => DiffFileView[]; anchor: string }) {
  const { files, store } = props;
  const counts = computed(() => {
    let added = 0, removed = 0;
    for (const file of files()) {
      added += file.additions;
      removed += file.deletions;
    }
    return diffCounts(added, removed);
  });
  const selected = signal("");
  const open = () => selected() === props.anchor;
  const label = () => store.settings().lang === "zh-CN" ? `已更改 ${files().length} 个文件`
    : `${files().length} file${files().length === 1 ? "" : "s"} changed`;
  return (
    <View style={{ borderRadius: 16, backgroundColor: alpha(colors.text, 0.045), paddingHorizontal: 12, paddingVertical: 6, gap: 4 }}>
      <Press accessibilityLabel={label()} accessibilityState={{ selected: open() }} onPress={() => selected.set(open() ? "" : props.anchor)}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 }}>
          <Icon name="diff" size={16} tint={colors.muted} />
          <Text style={{ flex: 1, color: colors.text, fontSize: 14, fontWeight: "600" }}>{label()}</Text>
          <If when={counts()}>
            <Text style={{ fontSize: 13, color: colors.muted, fontVariant: ["tabular-nums"] }}>{counts()}</Text>
          </If>
          <Icon name={open() ? "chevron-down" : "chevron"} size={16} tint={colors.muted} />
        </View>
      </Press>
      <If when={open()}>
        <WorkViewport><DiffViewCard files={files} layout={() => store.settings().diffLayout} /></WorkViewport>
      </If>
    </View>
  );
}

type Row<K extends ChatRow["kind"]> = Extract<ChatRow, { kind: K }>;
// Only the outer disclosure owns a viewport. Nested steps share its scroll
// and the final reply remains in the conversation's main list.
function WorkViewport(props: { nested?: boolean; follow?: boolean; children?: JSX.Element }) {
  if (props.nested) return <>{props.children}</>;
  let scroll: ScrollRef | undefined;
  let following = true;
  return (
    <Scroll
      ref={(node) => {
        scroll = node;
      }}
      smoothWheel
      bounces={false}
      scrollsToTop={false}
      keyboardShouldPersistTaps="handled"
      onScroll={(e) => {
        following = e.offset.y + e.size.height >= e.contentSize.height - 12;
      }}
      fadingEdgeLength={32}
      style={{
        minWidth: 0,
        maxWidth: "100%",
        maxHeight: Math.min(480, Math.round(windowSize().height * 0.52)),
      }}
      contentStyle={{ paddingRight: 10 }}
    >
      <View
        onLayout={() => {
          if (props.follow && following) scroll?.scrollToEnd({ animated: false });
        }}
      >
        {props.children}
      </View>
    </Scroll>
  );
}

type RowProps = { copyOnly?: boolean; nested?: boolean; row: () => ChatRow; store: DshStore; compact: boolean; match?: FindMark };

function workIcon(name: string): IconName {
  if (["read", "read_image", "write", "edit", "apply_patch"].includes(name)) return "file";
  if (["grep", "glob", "search", "webSearch", "web_search"].includes(name)) return "search";
  if (name.startsWith("subagent")) return "person";
  if (name === "bash" || name === "commands") return "terminal";
  return "spark";
}

function toolAction(name: string, zh: boolean) {
  const labels: Record<string, string[]> = {
    read: ["读取", "Read"], read_image: ["查看图片", "View image"], write: ["写入", "Write"],
    grep: ["搜索文件内容", "Search file contents"], glob: ["查找文件", "Find files"], edit: ["编辑", "Edit"],
    bash: ["执行命令", "Run command"], subagent: ["派生子智能体", "Spawn subagent"], subagent_fork: ["派生子智能体", "Spawn subagent"],
  };
  return labels[name]?.[zh ? 0 : 1];
}

function Disclosure(props: {
  thought?: string;
  item?: TranscriptItem;
  zh?: boolean;
  title: string;
  open: boolean;
  toggle: () => void;
  live?: boolean;
  compact: boolean;
  icon?: IconName;
  testID?: string;
}) {
  const hover = signal(false);
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.title}
      accessibilityState={{ selected: props.open }}
      onMouseEnter={() => hover.set(true)}
      onMouseLeave={() => hover.set(false)}
      activeStyle={{ opacity: 0.7 }}
      style={{ alignSelf: "flex-start", maxWidth: "100%", cursor: "pointer" }}
      onPress={props.toggle}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          minHeight: props.compact ? 40 : 26,
        }}
      >
        <View
          style={{
            width: 16,
            height: 16,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <If
            when={props.live && !props.thought && !props.open && !hover()}
            else={
              <Icon
                name={
                  props.thought
                    ? "spark"
                    : props.open
                      ? "chevron-down"
                      : hover()
                        ? "chevron"
                        : (props.icon ?? "spark")
                }
                size={16}
                tint={colors.muted}
              />
            }
          >
            <Spinner size={13} tint={colors.muted} />
          </If>
        </View>
        <If
          when={!!props.thought}
          else={
            <Text
              style={{
                flexShrink: 1,
                fontSize: 13,
                lineHeight: 20,
                numberOfLines: 1,
                color: hover() ? colors.text : colors.muted,
                transitionProperty: "color",
                transitionDuration: reduceMotion() ? 0 : 130,
              }}
            >
              {props.title}
            </Text>
          }
        >
          <ThoughtSummary
            text={props.thought!}
            open={props.open}
            zh={!!props.zh}
            live={!!props.live}
            since={props.item?.timestamp}
            duration={props.item?.durationMs}
          />
        </If>
      </View>
    </BaseButton>
  );
}

function thoughtBody(store: DshStore, item: TranscriptItem) {
  const original = reasoningText(item.reasoning ?? "").trim();
  const translated = reasoningText(item.reasoningTranslated ?? "").trim();
  return store.settings().cotTranslation ? translated || original : original || translated;
}

function AssistantMessage(props: { copyOnly?: boolean; nested?: boolean; row: () => Row<"assistant">; store: DshStore; compact: boolean; match?: FindMark }) {
  const { store, row } = props;
  const item = () => row().item;
  const zh = () => store.settings().lang === "zh-CN";
  const reasoning = computed(() => thoughtBody(store, item()));
  const manual = signal<boolean | null>(null);
  const open = () =>
    manual() ??
    (!thinking() &&
      (!store.settings().thinkingFold ||
        store.verboseTranscript() ||
        store.settings().transcriptView === "verbose"));
  const thinking = () => item().streaming && !item().text;
  const thoughtLabel = computed(() => {
    const label = thinking() ? (zh() ? "思考中…" : "Thinking…") : (zh() ? "思考" : "Reasoning");
    if (open() || !workPolicy(store.settings()).settledReasoningPreview) return label;
    const brief = reasoning().trim().replace(/^\*\*([^*]+)\*\*[\s\S]*$/, "$1").split("\n")[0].slice(0, 120);
    return brief ? `${label}  ·  ${brief}` : label;
  });
  let body: ViewRef | undefined;
  const actionItem = computed(() => {
    const durationMs = row().footnote?.durationMs;
    return durationMs == null ? item() : { ...item(), durationMs };
  });
  return (
    <View testID={`app-msg-${item().id}`} style={{ gap: 6 }}>
      <If when={!reasoning() && (item().reasoningTokens ?? 0) > 0}>
        <Text testID={`app-thought-count-${item().id}`} style={{fontSize:13, color:colors.muted}}>
          {`${zh() ? "思考" : "Reasoning"} · ${item().reasoningTokens} tokens`}
        </Text>
      </If>
      <If when={reasoning()}>
        <Disclosure
          compact={props.compact}
          live={thinking()}
          thought={reasoning()}
          item={item()}
          zh={zh()}
          title={thoughtLabel()}
          testID={`app-thought-toggle-${item().id}`}
          open={open()}
          toggle={() => {
            if (!reduceMotion()) body?.animateLayout({ type: "easeInEaseOut", duration: 180 });
            manual.set(!open());
          }}
        />
        <View
          ref={(node) => {
            body = node;
          }}
          style={{ overflow: "hidden", minHeight: 0 }}
        >
          <If when={open()}>
            <WorkViewport nested={props.nested} follow={thinking()}>
              <View
                testID={`app-thought-body-${item().id}`}
                style={{ paddingLeft: 21, paddingVertical: 3 }}
              >
                <Slot
                  name="conversation.chat.reasoning.body"
                  store={store}
                  owner={{ item: item(), text: reasoning() }}
                >
                  <ChatMarkdown
                    store={store}
                    secondary
                    text={reasoning()}
                    streaming={thinking()}
                    animate={store.settings().smoothStreaming}
                  />
                </Slot>
              </View>
            </WorkViewport>
          </If>
        </View>
      </If>
      <If when={item().text || item().attachments.length || item().dshUiBlocks.length}>
        <Reply item={item} store={store} match={props.match} />
      </If>
      <If when={item().interrupted}>
        <Text style={{ fontSize: 13, color: colors.muted }}>{zh() ? "已停止" : "Stopped"}</Text>
      </If>
      <If when={row().showActions && !item().streaming}>
        <MessageActions
          item={actionItem}
          store={store}
          compact={props.compact}
          copyOnly={props.copyOnly}
        />
        <Slot
          name="conversation.chat.assistant-actions"
          store={store}
          owner={{ item: actionItem() }}
        />
        <Slot name="conversation.chat.turnTail" store={store} owner={{ item: actionItem() }} />
      </If>
    </View>
  );
}

function FileLink(p: { store: DshStore; path: string; name?: string; description?: string | null; testID?: string }) {
  const opener = fileOpener(p.store);
  const enabled = () => !!opener && !!previewPath(p.store.transcript().cwd ?? "", p.path);
  const zh = () => p.store.settings().lang === "zh-CN";
  return <View class="flex-row items-center gap-2">
    <BaseButton disabled={!enabled()} testID={p.testID} accessibilityLabel={p.name || p.path}
      style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 9, cursor: enabled() ? "pointer" : "default" }}
      onPress={() => opener?.workspace(p.path)}>
      <Icon name="file" size={18} tint={colors.muted} />
      <View class="flex-1 gap-1">
        <If when={p.name}><Text class="text-sm font-semibold text-foreground">{p.name}</Text></If>
        <If when={p.description}><Text class="text-sm text-foreground">{p.description}</Text></If>
        <PathLabel path={p.path} passive />
      </View>
    </BaseButton>
    <Tool compact name="copy" label={zh() ? "复制路径" : "Copy path"} onPress={() => void copyText(p.path, zh())} />
  </View>;
}

function CallView(props: { call: () => Call; store: DshStore; placement?: Row<"tool">["placement"] }) {
  const { call, store } = props;
  const replies = () => {
    const card = call().card;
    return card?.type === "questions" ? card.replies : [];
  };
  const view = () => {
    const card = call().card;
    return card?.type === "view" ? card.view : null;
  };
  const media = () => {
    const card = call().card;
    return card?.type === "media" ? card : null;
  };
  const mediaLabel = () => {
    const zh = store.settings().lang === "zh-CN";
    if (media()?.status === "running") return zh ? "生成中…" : "Generating…";
    if (media()?.status === "failed") return media()?.error || (zh ? "生成失败" : "Generation failed");
    return zh ? "已生成" : "Generated";
  };
  return (
    <View style={{ gap: 6 }}>
      <If when={props.placement !== "cardOnly"}>
        <Slot
          name="tool.call.toolview"
          store={store}
          entryKey={call().tool.name}
          owner={{ tool: call().tool }}
        >
          <ToolStep tool={() => call().tool} store={store} />
        </Slot>
        <Each of={call().approvals} key={(r) => r.eventId}>
          {(request) => <ApprovalCard store={store} request={request} />}
        </Each>
      </If>
      <If when={props.placement !== "rowOnly"}>
        <If when={view()}>
          <Slot
            name="tool.view.cordis"
            store={store}
            entryKey={call().tool.name}
            owner={{ tool: call().tool, block: view() }}
          >
            <DshUiCard store={store} block={view} />
          </Slot>
        </If>
        <If when={media()}>
          <View
            style={{
              borderRadius: 12,
              padding: 12,
              gap: 5,
              backgroundColor: alpha(colors.text, 0.05),
            }}
          >
            <Text style={{ color: colors.muted, fontSize: 13, userSelect: "text" }}>
              {mediaLabel()}
            </Text>
            <Slot
              name="tool.call.images"
              store={store}
              owner={{ tool: call().tool, paths: media()?.paths }}
            >
              <Each of={media()?.paths ?? []} key="index">
                {(path) => <FileLink store={store} path={path()} />}
              </Each>
            </Slot>
          </View>
        </If>
        <Each of={replies()} key={r => r.id}>
          {reply => (
            <View style={{ borderRadius: 12, padding: 12, gap: 5, backgroundColor: alpha(colors.text, 0.05) }}>
              <Text style={{ color: colors.muted, fontSize: 13, userSelect: "text" }}>{reply().question}</Text>
              <Text style={{ color: colors.text, fontSize: 15, userSelect: "text" }}>{reply().answer}</Text>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

function Run(props: { nested?: boolean; row: () => Process | Row<"group" | "peer">; store: DshStore; compact: boolean }): JSX.Element {
  const { row, store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const selected = signal<boolean | null>(null);
  const tools = () => { const r = row(); return r.kind === "process" ? [] : r.tools; };
  let group: ViewRef | undefined;
  const process = () => { const r = row(); return r.kind === "process" ? r : undefined; };
  const turn = () => process()?.scope === "turn";
  const live = () => row().live;
  // A text-only thought can be wrapped by both a turn and a step. One
  // disclosure should reveal it, without opening two more nested controls.
  const thoughtItem = computed(() => {
    let group = process();
    if (!group?.collapsible || group.collapsedRows.length) return;
    while (group.rows.length === 1) {
      const only: ChatRow = group.rows[0];
      if (only.kind === "process") {
        group = only;
        continue;
      }
      if (
        only.kind === "assistant" &&
        !only.item.text &&
        !only.item.attachments.length &&
        !only.item.dshUiBlocks.length &&
        !only.item.dshAppBlocks.length &&
        !only.item.interrupted
      )
        return only.item;
      break;
    }
  });
  const singleThought = computed(() => {
    const item = thoughtItem();
    return item ? thoughtBody(store, item) : "";
  });
  const open = () =>
    tools().some((t) => t.approvals.length) ||
    (selected() ??
      (singleThought() && !live() && !store.settings().thinkingFold
        ? true
        : process()?.defaultOpen) ??
      (live() ||
        row().kind === "peer" ||
        store.verboseTranscript() ||
        tools().some((t) => t.tool.status === "error")));
  const steps = (): ChatRow[] => {
    const r = process();
    if (!r) return [];
    if (open()) return r.rows;
    return r.scope === "turn" ? r.collapsedRows : [];
  };
  const title = computed(() => {
    const r = row();
    if (r.kind === "process") {
      if (singleThought() && !r.live) {
        const label = zh() ? "思考" : "Reasoning";
        return r.scope === "turn" ? `${label} · ${workTitle(r, zh())}` : label;
      }
      return workTitle(r, zh());
    }
    if (r.kind === "peer") {
      const recipients = new Set<string>();
      for (const { tool } of [...r.earlier, ...r.tools]) {
        const args = tool.metadata;
        if (tool.name === "peers_send" && args && typeof args === "object" && !Array.isArray(args) && typeof args.to === "string") recipients.add(args.to);
      }
      return [zh() ? "Agent 对话" : "Agent conversation", ...recipients].join(" · ");
    }
    return zh() ? `${r.tools.length} 次工具调用` : `${r.tools.length} tool calls`;
  });
  const shown = signal(title());
  let changed = Date.now();
  effect(() => {
    const value = title();
    const publish = () => { shown.set(value); changed = Date.now(); };
    const wait = live() ? 150 - (Date.now() - changed) : 0;
    const timer = setTimeout(publish, Math.max(0, wait));
    return () => clearTimeout(timer);
  });
  const toggle = () => {
    if (!reduceMotion()) group?.animateLayout({ type: "easeInEaseOut", duration: 180 });
    selected.set(!open());
  };
  return (
    <View style={{ gap: 0 }}>
      <If
        when={process()?.collapsible !== false}
        else={<Text style={{ fontSize: 13, color: colors.muted }}>{shown()}</Text>}
      >
        <Disclosure
          testID={`work-${row().key}`}
          title={shown()}
          live={live()}
          compact={props.compact}
          open={open()}
          toggle={toggle}
          thought={turn() ? undefined : singleThought()}
          item={thoughtItem()}
          zh={zh()}
          icon={turn() ? "clock" : workIcon(process()?.activity ?? "")}
        />
      </If>
      <View
        ref={(node) => {
          group = node;
        }}
        style={{ overflow: "hidden", minHeight: 0, paddingTop: open() || steps().length ? 4 : 0 }}
      >
        <If when={open() && singleThought()}>
          <WorkViewport nested={props.nested} follow={live()}>
            <View
              testID={`app-thought-body-${row().key}`}
              style={{ paddingLeft: 21, paddingVertical: 3 }}
            >
              <ChatMarkdown
                store={store}
                secondary
                text={singleThought()}
                streaming={live()}
                animate={store.settings().smoothStreaming}
              />
            </View>
          </WorkViewport>
        </If>
        <If when={!singleThought() && (steps().length || (open() && tools().length))}>
          <WorkViewport nested={props.nested}>
            <View style={turn() ? { gap: 9 } : { marginLeft: 6, borderLeftWidth: 1, borderColor: colors.border, paddingLeft: 12, gap: 2 }}>
              <Each of={steps()} key={r => r.key}>{step => <ChatMessage nested row={step} store={store} compact={props.compact} />}</Each>
              <Each of={tools()} key={t => t.key}>{call => <CallView call={call} store={store} />}</Each>
            </View>
          </WorkViewport>
        </If>
      </View>
    </View>
  );
}

function Pending(props: { row: () => Row<"pending">; store: DshStore }) {
  const button = messageActionButton;
  const { store, row } = props;
  const prompt = () => row().prompt;
  const zh = () => store.settings().lang === "zh-CN";
  const status = () => {
    if (prompt().failed) return zh() ? "发送失败" : "Send failed";
    if (!prompt().inboxId) return zh() ? "发送中…" : "Sending…";
    if (prompt().slot === "next-step") return zh() ? "下一步插话" : "Next step";
    return zh() ? "排队中" : "Queued";
  };
  const remove = () => {
    const sessionId = store.activeSessionId();
    if (sessionId)
      void store.sessionCommand("sessions/updateQueue", {
        sessionId,
        op: "remove",
        id: prompt().id,
      });
  };
  return (
    <View style={{ alignItems: "flex-end", gap: 5 }}>
      <View style={{ maxWidth: "82%", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12, backgroundColor: alpha(colors.text, 0.075) }}>
        <Text style={{ userSelect: "text", fontSize: textSize(store), lineHeight: textSize(store) + 8, color: colors.muted }}>{prompt().text}</Text>
        <If when={prompt().attachments.length > 0}>
          <Text style={{ color: colors.muted, fontSize: 13 }}>{zh() ? `${prompt().attachments.length} 个附件` : `Attachments: ${prompt().attachments.length}`}</Text>
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: button().height }}>
        <LucideIcon
          name={prompt().failed ? "circle-alert" : "clock"}
          size={12}
          tint={colors.muted}
        />
        <Text style={{ fontSize: 12, marginHorizontal: 6, color: colors.muted }}>{status()}</Text>
        <If when={!!prompt().inboxId && prompt().sourceKind !== "tool-jobs"}>
          {pendingActions(store, prompt, button)}
          <BaseButton
            accessibilityLabel={zh() ? "移出队列" : "Remove from queue"}
            tooltip={<Tip label={zh() ? "移出队列" : "Remove from queue"} />}
            style={button()}
            hoverStyle={menuHighlight()}
            activeStyle={menuPressed()}
            focusVisibleStyle={focusRing()}
            onPress={remove}
          >
            <LucideIcon name="x" size={14} tint={colors.muted} />
          </BaseButton>
        </If>
      </View>
    </View>
  );
}

export function ChatMessage(props: RowProps): JSX.Element {
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  // Recycled list cells must not carry a disclosure into another turn. The
  // outer List keeps the same key when a pending bubble becomes a user row.
  return (
    <Slot
      name="conversation.chat.node"
      store={store}
      entryKey={props.row().kind}
      owner={{ row: props.row() }}
    >
      <Each of={[props.row()]} key={(r) => `${r.kind}:${r.key}`}>
        {(row) => {
          const as = <K extends ChatRow["kind"]>() => row() as Row<K>;
          switch (row().kind) {
            case "user":
              return (
                <UserMessage
                  match={props.match}
                  copyOnly={props.copyOnly}
                  item={() => as<"user">().item}
                  store={store}
                  compact={props.compact}
                />
              );
            case "assistant":
              return (
                <AssistantMessage
                  match={props.match}
                  copyOnly={props.copyOnly}
                  nested={props.nested}
                  row={as<"assistant">}
                  store={store}
                  compact={props.compact}
                />
              );
            case "notice": {
              const item = () => as<"notice">().item;
              if (item().noticeKind === "separator")
                return (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingTop: 6,
                      paddingBottom: 2,
                    }}
                  >
                    <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
                    <If when={item().text}>
                      <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 14 }}>
                        {item().text}
                      </Text>
                    </If>
                    <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
                  </View>
                );
              if (item().noticeKind === "caption") {
                const open = signal(false);
                const details = () => as<"notice">().details ?? [];
                const caption = {
                  color: colors.muted,
                  fontSize: 12,
                  lineHeight: 16,
                  textAlign: "center",
                } as const;
                return (
                  <View style={{ alignSelf: "center", maxWidth: "92%" }}>
                    <If
                      when={details().length > 0}
                      else={<Text style={caption}>{item().text}</Text>}
                    >
                      <BaseButton
                        accessibilityLabel={item().text}
                        accessibilityState={{ expanded: open() }}
                        onPress={() => open.set(!open())}
                        activeStyle={{ opacity: 0.7 }}
                      >
                        <Text style={caption}>{item().text}</Text>
                      </BaseButton>
                      <If when={open()}>
                        <Text style={caption}>{details().join("\n")}</Text>
                      </If>
                    </If>
                  </View>
                );
              }
              return (
                <Text
                  testID={`app-msg-${item().id}`}
                  style={{ color: colors.muted, fontSize: 13, lineHeight: 20, userSelect: "text" }}
                >
                  {item().text}
                </Text>
              );
            }
            case "process":
            case "group":
            case "peer":
              return (
                <Run
                  nested={props.nested}
                  row={as<"process" | "group" | "peer">}
                  store={store}
                  compact={props.compact}
                />
              );
            case "tool":
              return (
                <CallView
                  store={store}
                  call={() => as<"tool">().call}
                  placement={as<"tool">().placement}
                />
              );
            case "changes":
              return (
                <ChangedFiles
                  store={store}
                  files={() => as<"changes">().files}
                  anchor={row().key}
                />
              );
            case "artifacts":
              return (
                <View style={{ gap: 6 }}>
                  <Each of={as<"artifacts">().files} key={(file) => file.id}>
                    {(file) => (
                      <View
                        style={{
                          padding: 12,
                          backgroundColor: alpha(colors.text, 0.045),
                          borderRadius: 12,
                        }}
                      >
                        <Slot
                          name="deliverables.file.actions"
                          store={store}
                          owner={{ file: file() }}
                        />
                        <FileLink
                          store={store}
                          testID={"artifact-file-" + file().id}
                          path={file().path}
                          name={file().name}
                          description={file().description}
                        />
                      </View>
                    )}
                  </Each>
                </View>
              );
            case "approval":
              return (
                <Slot
                  name="conversation.approval.detail"
                  store={store}
                  owner={{ request: as<"approval">().request }}
                >
                  <ApprovalCard store={store} request={() => as<"approval">().request} />
                </Slot>
              );
            case "question":
              return <QuestionCard store={store} request={() => as<"question">().request} />;
            case "pending":
              return <Pending row={as<"pending">} store={store} />;
            case "command":
              return (
                <Slot
                  name="conversation.chat.commandview"
                  store={store}
                  entryKey={as<"command">().command.text.split(/\s/)[0].replace(/^\//, "")}
                  owner={{ command: as<"command">().command }}
                >
                  <Text
                    style={{
                      color: colors.muted,
                      fontSize: 13,
                      lineHeight: 20,
                      userSelect: "text",
                    }}
                  >
                    {as<"command">().command.text}
                  </Text>
                </Slot>
              );
            case "footnote": {
              const trace = () => as<"footnote">().trace;
              const label = () =>
                trace().endReason === "completed"
                  ? zh()
                    ? "已完成"
                    : "Completed"
                  : trace().endReason === "aborted"
                    ? zh()
                      ? "已停止"
                      : "Stopped"
                    : zh()
                      ? "已中断"
                      : "Interrupted";
              return (
                <Text style={{ color: colors.muted, fontSize: 12, textAlign: "right" }}>
                  {trace().durationMs
                    ? `${label()} · ${elapsed(trace().durationMs!, zh())}`
                    : label()}
                </Text>
              );
            }
          }
        }}
      </Each>
    </Slot>
  );
}
