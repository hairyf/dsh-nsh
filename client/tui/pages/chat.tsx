import { batch, cleanup, computed, effect, List, Scroll, signal, Text, View, windowSize, type ListRef } from "nsh";
import { Button, Collapsible } from "nsh/base";
import { ApprovalCard } from "../../components/native/interaction-cards";
import { QuestionCard } from "../ui/question-card";
import type { DshStore } from "../../shared/app-store";
import type { SidePanel } from "../side-panel/controller";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import type { TuiScene } from "../types/navigation";
import { localized } from "../utils/locale";
import { projectFeed, RAIL_COLUMNS, ROW_CAP, timelineTargets, type Prompt } from "../messages/transcript-model";
import { TranscriptRow } from "../messages/transcript-row";
import { imageInspectorOpen } from "../prompt/image-inspector";
import { Welcome } from "./welcome";
import { TimelineRail } from "../ui/timeline-rail";
import { WorkingLine } from "../ui/working-line";

interface ChatProps {
  store: DshStore;
  onOpenFile: SidePanel["openFile"];
  panelOpen: () => boolean;
  activePanel: () => string;
  onOpenPlan: () => void;
  todoFolded: () => boolean;
  questionFolded: () => boolean;
  onToggleQuestionFold?: () => void;
  onTogglePanel: () => void;
  onToggleTodoFold: () => void;
  onScene: (scene: TuiScene) => void;
  showAll?: () => boolean;
  onToggleShowAll?: () => void;
  registerPage?: (page: (direction: -1 | 1) => void) => void;
  registerEnd?: (end: () => void) => void;
}

const plain = "font-mono text-xs text-foreground";
const muted = "font-mono text-xs text-muted-foreground";
const one = { numberOfLines: 1 };
const estimate = CELL_HEIGHT * 2;

function GoalFooter(props: ChatProps & { rows: () => number }) {
  const { conversation: transcript, settings } = props.store;
  const todos = () => transcript().todos;
  const done = () => todos().filter((todo) => todo.status === "completed").length;
  const live = () => todos().find((todo) => todo.status === "in_progress");
  const visible = computed(() => {
    const budget = Math.min(8, Math.max(1, Math.floor(props.rows() / 3)));
    const current = todos().findIndex((todo) => todo.status === "in_progress");
    const first = Math.max(0, Math.min(current - 1, todos().length - budget));
    return todos().slice(first, first + budget);
  });
  return (
    <If when={!props.panelOpen() || props.activePanel() !== "todo"}>
      <View class="px-2">
        <If when={transcript().goal.active}>
          <Text class="font-mono text-xs font-bold text-foreground" style={one}>
            {`${transcript().goal.paused ? "Ⅱ" : "◎"} ${transcript().goal.objective}`}
          </Text>
        </If>
        <If when={todos().length && (transcript().running || done() < todos().length)}>
          <Collapsible
            open={!props.todoFolded()}
            content={
              <View>
                <Each of={visible()} key={(todo) => todo.id}>
                  {(todo, index) => (
                    <Text class={todo().status === "completed" ? muted : plain} style={one}>
                      {`${index() === visible().length - 1 ? "└─" : "├─"} ${todo().status === "completed" ? "✓" : todo().status === "in_progress" ? "●" : "○"} ${todo().title}`}
                    </Text>
                  )}
                </Each>
                <If when={todos().length > visible().length}>
                  <Text
                    class={muted}
                    style={one}
                  >{`… ${todos().length - visible().length} ${localized(settings().lang, "more", "项未显示")}`}</Text>
                </If>
              </View>
            }
          >
            <Button
              focusable={false}
              expanded={!props.todoFolded()}
              onPress={props.onToggleTodoFold}
            >
              <Text class={muted} style={one}>
                {`${props.todoFolded() ? "▸" : "▾"} ✓ ${done()}/${todos().length}` +
                  (props.todoFolded() && live() ? `  ● ${live()?.title}` : "")}
              </Text>
            </Button>
          </Collapsible>
        </If>
      </View>
    </If>
  );
}

function Conversation(props: ChatProps) {
  const { store } = props;
  const { conversation: transcript, settings } = store;
  const label = (en: string, zh: string) => localized(settings().lang, en, zh);
  const width = signal(windowSize().width);
  const height = signal(windowSize().height);
  const columns = () => Math.floor(width() / CELL_WIDTH);
  const rows = () => Math.floor(height() / CELL_HEIGHT);
  const localAll = signal(false);
  const showAll = () => props.showAll?.() ?? localAll();
  const toggleHistory = () => props.onToggleShowAll ? props.onToggleShowAll() : localAll.update((value) => !value);
  const feed = computed(() => projectFeed(transcript(), settings().turnUsageRow, settings().lang, settings().jobGroupFold));
  const items = () => feed().rows;
  const first = computed(() => showAll() ? 0 : Math.max(0, items().length - ROW_CAP));
  const visible = computed(() => first() ? items().slice(first()) : items());
  const turns = () => feed().turns;
  const dismissed = signal<string | undefined>(undefined);
  const bodyColumns = () => Math.max(1, columns() - 2 - (settings().scrollGutter === "timeline" && columns() >= 60 ? RAIL_COLUMNS : 0));
  // Native List recycles cells. Fold overrides belong to transcript identities,
  // not the views that happen to be on screen this frame.
  const expanded = signal(new Set<string>());
  function toggle(key: string) {
    const next = new Set(expanded());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    expanded.set(next);
  }

  let list: ListRef | undefined;
  const top = signal(0);
  const viewport = signal(0);
  const content = signal(0);
  const maxScroll = () => Math.max(0, content() - viewport());
  const bottom = () => top() >= maxScroll() - 0.5;
  const position = signal({ index: 0, offset: 0 });
  const measurements = new Map<string, number>();
  const revision = signal(0);
  const targets = computed(() => {
    revision();
    return timelineTargets(turns(), {
      index: position().index + first(), offset: position().offset, remaining: maxScroll() - top(),
    }, first(), (index) => measurements.get(items()[index]?.id) ?? estimate);
  });
  let request = 0;
  function measure() {
    const token = ++request;
    list?.measureScrollPosition().then((value) => {
      if (token === request && value) position.set(value);
    });
  }
  cleanup(() => { request++; });
  function scrollBy(delta: number) {
    list?.scrollToOffset({ offset: Math.max(0, Math.min(maxScroll(), top() + delta)), animated: false });
  }
  function end() {
    list?.scrollToEnd({ animated: false });
  }
  props.registerPage?.((direction) => scrollBy(direction * Math.max(CELL_HEIGHT, viewport() - CELL_HEIGHT)));
  props.registerEnd?.(end);
  const seeking = signal<string | null>(null);
  function seek(prompt?: Prompt) {
    if (!prompt) return;
    if (prompt.index < first()) toggleHistory();
    seeking.set(prompt.id);
  }
  effect(() => {
    const id = seeking();
    if (!id) return;
    const index = visible().findIndex((row) => row.id === id);
    if (index < 0) return;
    list?.scrollToIndex({ index, viewPosition: 0, animated: false });
    seeking.set(null);
  });
  const pending = () => transcript().approvals.length > 0 || transcript().questions.length > 0;
  const heading = () => (
    <View>
      <If when={!settings().minimal && first() === 0}>
        <Welcome
          store={store}
          columns={bodyColumns}
          rows={() => Math.floor(viewport() / CELL_HEIGHT) || rows() - 1}
          scrollTop={top}
          started={() => store.sending() || transcript().running || turns().length > 0}
          onOpen={() => props.onScene(store.activeSessionId() ? "supervisor" : "launchpad")}
        />
      </If>
      <If when={first() > 0}>
        <Button focusable={false} onPress={toggleHistory} testID="tui-show-earlier" style={{ marginBottom: CELL_HEIGHT }}>
          <Text class={muted} style={one}>{label(`── Show ${first()} previous messages (ctrl+e) ──`, `── 显示之前的 ${first()} 条消息（ctrl+e）──`)}</Text>
        </Button>
      </If>
    </View>
  );

  return (
    <View class="flex-1 overflow-hidden" testID="tui-chat-screen" onLayout={({ bounds }) => {
      width.set(bounds.size.width);
      height.set(bounds.size.height);
    }}>
      <View class="flex-row px-2 gap-2 items-center" style={{ height: CELL_HEIGHT, flexShrink: 0 }}>
        <Button focusable={false} class="flex-1" onPress={() => targets().pinned && !bottom() ? seek(targets().pinned) : props.onScene("supervisor")}>
          <Text class={muted} style={one}>{!bottom() && targets().pinned
            ? `❯ ${targets().pinned?.preview}` : transcript().title || label("Sessions", "会话")}</Text>
        </Button>
        <If when={!bottom()}>
          <Button focusable={false} onPress={end} testID="tui-scroll-to-bottom"><Text class={plain}>{label("↓ Latest", "↓ 最新")}</Text></Button>
        </If>
        <Button focusable={false} testID="tui-toggle-panel-btn" expanded={props.panelOpen()} onPress={props.onTogglePanel}>
          <Text class={muted}>{props.panelOpen() ? "▸" : "◂"}{columns() >= 45 ? " ctrl+b" : ""}</Text>
        </Button>
      </View>
      <View class="flex-1 flex-row overflow-hidden">
        <View selectable class="flex-1">
          <List
            ref={(node) => {
              list = node;
            }}
            testID="tui-message-list"
            each={visible()}
            keyExtractor={(item) => item.id}
            class="flex-1"
            contentStyle={{ gap: CELL_HEIGHT, paddingHorizontal: CELL_WIDTH }}
            header={heading}
            estimatedItemSize={estimate}
            initialScrollAtEnd
            maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 1 }}
            scrollbar={settings().scrollGutter === "scrollbar"}
            onLayout={({ bounds }) => { viewport.set(bounds.size.height); measure(); }}
            onContentSizeChange={({ size }) => { content.set(size.height); measure(); }}
            onScroll={(event) => {
              batch(() => {
                top.set(Math.max(0, event.offset.y));
                viewport.set(event.size.height);
                content.set(event.contentSize.height);
              });
              measure();
            }}>
            {(item) => (
              <View onLayout={({ bounds }) => {
                const size = bounds.size.height + CELL_HEIGHT;
                if (measurements.get(item().id) === size) return;
                measurements.set(item().id, size);
                revision.update((v) => v + 1);
              }}>
                <TranscriptRow store={store} entry={item} columns={bodyColumns} isExpanded={(key) => expanded().has(key)} toggle={toggle} onOpenFile={props.onOpenFile}
                  failureHint={() => feed().failedCall === item().id && dismissed() !== item().id}
                  onTrajectory={() => { dismissed.set(item().id); props.onScene("trajectory"); }} />
              </View>
            )}
          </List>
        </View>
        <If when={settings().scrollGutter === "timeline" && columns() >= 60}>
          <View style={{ width: RAIL_COLUMNS * CELL_WIDTH, flexShrink: 0 }}>
            <TimelineRail items={() => transcript().items} turns={turns} targets={targets} selectedTurn={() => targets().active?.turn ?? null}
              onSelectTurn={(turn) => seek(turns().find((entry) => entry.turn === turn))} onSeek={seek}
              viewport={viewport} columns={columns} maxScroll={maxScroll} scrollTop={top}
              onScrollBy={scrollBy} hoverEnabled={() => !pending() && !store.overlay()} />
          </View>
        </If>
      </View>
      <WorkingLine store={store} columns={columns} />
      <If when={!pending() && transcript().timeline.activePlanId && (!props.panelOpen() || props.activePanel() !== "timeline")}>
        <Button testID="tui-plan-progress" focusable={false} onPress={props.onOpenPlan}
          style={{ height: CELL_HEIGHT, flexShrink: 0, paddingHorizontal: CELL_WIDTH }}>
          <Text class={muted} style={one}>{`${transcript().timeline.paused ? "Ⅱ" : "▸"} ${Math.round(transcript().timeline.progressPercent)}% · ${transcript().timeline.planTitle}`}</Text>
        </Button>
      </If>
      <If when={!pending()}>
        <GoalFooter {...props} rows={rows} />
      </If>
      <If
        when={
          transcript().approvals.length && store.overlay() === null && !imageInspectorOpen(store)
        }
      >
        <Scroll
          style={{
            maxHeight: Math.max(CELL_HEIGHT * 2, Math.floor(rows() * 0.65) * CELL_HEIGHT),
            flexShrink: 0,
          }}
        >
          <If when={transcript().approvals[0]}>
            {(request) => <ApprovalCard store={store} request={request} />}
          </If>
        </Scroll>
      </If>
      {/* Park the batch, but not its input or bindings, behind an approval or modal. */}
      <QuestionCard store={store} rows={rows} columns={columns} folded={props.questionFolded}
        onToggleFold={props.onToggleQuestionFold} />
    </View>
  );
}

export function TuiChatScreen(props: ChatProps) {
  // Reset the recycled list and local row state on actual session changes only.
  return <Each of={[props.store.activeSessionId()]}>{() => <Conversation {...props} />}</Each>;
}
