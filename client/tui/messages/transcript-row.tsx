import { MarkdownView, markdownForDisplay } from "../../components/markdown-link";
import { ImageInspector } from "../prompt/image-inspector";
import { linkedSignal, computed, effect, Image, signal, Text, View } from "nsh";
import { writeClipboard } from "../prompt/clipboard";
import { Button, Collapsible } from "nsh/base";
import { buttonLabel, buttonLook } from "../../components/gallery-ui/look/button";
import { disclosureTriggerLook } from "../../components/gallery-ui/look/disclosure";
import type { DshStore } from "../../shared/app-store";
import { messageFile } from "../../shared/file-preview";
import type { SidePanel } from "../side-panel/controller";
import { attachmentSource, isSessionImage } from "../../shared/attachment-source";
import type { AttachmentRef, TranscriptItem } from "../../shared/domain-types";
import { DiffViewCard } from "../../components/native/diff-view-card";
import { DshUiCard } from "../../components/native/dsh-ui-card";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { localized } from "../utils/locale";
import {
  assistantText, cleanText, failureText, foldLines, formatDuration, revealEnd, thoughtCountLabel,
  thoughtExpanded, thoughtPreview, thoughtText, usage, type FeedRow,
} from "./transcript-model";
import { toolArgs, toolOutput, toolTitle, verdict } from "./tool-model";

const plain = "text-xs font-mono text-foreground";
const muted = "text-xs font-mono text-muted-foreground";
const indent = { width: CELL_WIDTH * 2, flexShrink: 0 };
const single = { numberOfLines: 1 };
const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

interface RowProps {
  onOpenFile?: SidePanel["openFile"];
  entry: () => FeedRow;
  columns: () => number;
  store: DshStore;
  isExpanded: (key: string) => boolean;
  toggle: (key: string) => void;
  failureHint: () => boolean;
  onTrajectory: () => void;
}

function foldMarker(store: DshStore, hidden: number) {
  const n = hidden < 10000 ? String(hidden) : hidden < 1000000 ? `${(hidden / 1000).toFixed(hidden < 100000 ? 1 : 0)}k` : `${(hidden / 1000000).toFixed(1)}m`;
  return localized(store.settings().lang, `… ${n} chars folded (click or ctrl+o to expand)`, `… 已折叠 ${n} 字符（点击或 ctrl+o 展开）`);
}

// Native text owns grapheme wrapping. Keeping the marker in a separate fixed
// column gives both soft wraps and explicit newlines the same hanging indent.
function UserPrompt(props: { text: () => string }) {
  return (
    <View class="flex-row items-start">
      <Text class="font-mono text-xs text-foreground font-bold" style={indent}>❯</Text>
      <Text class="font-mono text-xs text-foreground font-bold flex-1">{props.text()}</Text>
    </View>
  );
}

function Thinking(props: { row: RowProps; entry: () => Extract<FeedRow, { kind: "thought" }> }) {
  const { store, toggle, isExpanded } = props.row;
  const item = () => props.entry().item;
  const label = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const live = computed(() => props.entry().phase === "live");
  const open = () => live() || (props.entry().phase === "sealed" && !store.settings().thinkingFold);
  const key = () => `${props.entry().id}:${open() ? "live" : "settled"}`;
  const expanded = () => thoughtExpanded(props.entry().phase, store.settings().thinkingFold, isExpanded(key()), store.verboseTranscript());
  const text = computed(() => thoughtText(item(), store.settings().cotTranslation));
  const count = computed(() => thoughtCountLabel(item(), live(), store.settings().lang));
  const visible = displayStream(text, live, () => props.entry().id, () => store.settings().smoothStreaming);
  const frame = signal(0);
  effect(() => {
    if (!live()) return;
    const timer = setInterval(() => frame.update((value) => (value + 1) % frames.length), 80);
    return () => clearInterval(timer);
  });
  // The preview tracks the newest ARRIVED text, even during smooth reveal.
  const preview = computed(() => thoughtPreview(text()));
  return (
    <View>
      <Button
        expanded={count() ? undefined : expanded()}
        disabled={!!count()}
        testID={`tui-thought-${item().id}`}
        {...disclosureTriggerLook({ disabled: () => !!count() })}
        focusable={false}
        onPress={() => toggle(key())}
      >
        <Text class={muted} style={single}>
          {(live()
            ? `${frames[frame()]} `
            : store.settings().minimal
              ? "* "
              : count()
                ? "· "
                : "") +
            (count() || label("Thinking", "思考")) +
            (count()
              ? ""
              : live()
                ? "…"
                : expanded()
                  ? ""
                  : label(" (ctrl+o to expand)", "（ctrl+o 展开）"))}
        </Text>
      </Button>
      <If when={!count() && open() && !expanded()}>
        <View style={{ height: 3 * CELL_HEIGHT, overflow: "hidden" }}>
          <Each of={preview()} key="index">
            {(line, index) => (
              <View class="flex-row" style={{ height: CELL_HEIGHT }}>
                <Text class={muted}>  │ </Text>
                <Text class="text-xs font-mono text-muted-foreground italic flex-1"
                  style={{ numberOfLines: 1, textOverflow: index() === 2 ? "ellipsis-start" : "ellipsis" }}>{line()}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={!count() && expanded()}>
        <View class="flex-row items-start">
          <Text class={muted}>  ⎿ </Text>
          <MarkdownView class="flex-1" markdown={markdownForDisplay(visible(), live(), label("Incomplete link", "链接不完整"))} options={{ streaming: live(), images: false }} classes={{ root: muted }} />
        </View>
      </If>
    </View>
  );
}

function ToolMessage(props: { row: RowProps; entry: () => Extract<FeedRow, { kind: "tool" }> }) {
  const { store, isExpanded, toggle } = props.row;
  const tool = () => props.entry().tool;
  const lang = () => store.settings().lang;
  const key = () => props.entry().id;
  const expanded = () => store.verboseTranscript() || isExpanded(key());
  const running = computed(() => tool().status === "running" && !props.entry().closed);
  const start = computed(() => (running() ? props.entry().startedAt : undefined));
  const now = linkedSignal(() => {
    start();
    return Date.now();
  });
  effect(() => {
    if (start() == null) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  const elapsed = () => start() == null ? "" : ` (${formatDuration(now() - start()!)})`;
  const source = computed(() => tool().status === "error" ? failureText(tool(), lang()) : tool().outputPreview);
  const output = computed(() => toolOutput(source(), running(), expanded(), Math.max(1, props.row.columns() - 4)));
  const args = computed(() => expanded() ? toolArgs(tool()) : "");
  const result = computed(() => verdict(tool()));
  const title = computed(() => {
    const { name, status, durationMs } = tool();
    const display = name ? name[0].toUpperCase() + name.slice(1) : localized(lang(), "Tool", "工具");
    const { detail, hidden } = toolTitle(tool(), store.settings().foldTerminalCommand, expanded(), n => foldMarker(store, n));
    const body = hidden ? `${detail} · +${hidden} ${localized(lang(), "lines", "行")}` : detail;
    const mark = status === "running" ? "○" : status === "error" ? "✗" : "●";
    const duration = durationMs != null ? ` · ${formatDuration(durationMs)}` : "";
    return `${mark} ${cleanText(display)}${body ? `(${body})` : ""}${duration}`;
  });
  return (
    <View class="bg-muted">
      <Button
        expanded={expanded()}
        {...disclosureTriggerLook({
          style: { flexDirection: "column", alignItems: "stretch", gap: 0 },
        })}
        onPress={() => toggle(key())}
      >
        <Text class="text-xs font-mono font-bold text-foreground">{title()}</Text>
        <If when={args()}>
          <View class="flex-row items-start">
            <Text class={muted}>  ⎿ </Text>
            <Text class="text-xs font-mono text-muted-foreground flex-1">{args()}</Text>
          </View>
        </If>
        <If when={running()}>
          <Text class={muted} style={single}>{`  ⎿ ${localized(lang(), "Running…", "运行中…")}${elapsed()}`}</Text>
        </If>
        <If when={!running() && tool().status === "running"}>
          <Text class={muted}>{localized(lang(), "  ⎿ No result recorded", "  ⎿ 未记录结果")}</Text>
        </If>
        <If when={running() && output().omitted > 0}>
          <Text class={muted} style={single}>{localized(lang(), `    … ${output().omitted} lines omitted`, `    … 已省略 ${output().omitted} 行`)}</Text>
        </If>
        <Each of={output().lines} key="index">
          {(line, index) => (
            <View class="flex-row items-start">
              <Text class={muted}>{index() === 0 && !running() ? "  ⎿ " : "    "}</Text>
              <Text class={tool().status === "error" ? plain : muted}
                style={{ flex: 1, numberOfLines: expanded() ? undefined : 1 }}>{line() || " "}</Text>
            </View>
          )}
        </Each>
        <If when={!running() && output().omitted > 0}>
          <Text class={muted} style={single}>{expanded() ? localized(lang(),
            `    … showing the first 400/${output().total} lines`, `    … 只显示前 400/${output().total} 行`) : localized(lang(),
            `    … ${output().omitted} more lines (ctrl+o to expand)`, `    … 另有 ${output().omitted} 行（ctrl+o 展开）`)}</Text>
        </If>
        <If when={result()?.exit != null}>
          <Text class={plain}>{localized(lang(), `    Exit code ${result()?.exit}`, `    退出码 ${result()?.exit}`)}</Text>
        </If>
        <If when={result()?.signal}>
          <Text class={plain}>{localized(lang(), `    Killed by signal ${result()?.signal}`, `    被信号 ${result()?.signal} 终止`)}</Text>
        </If>
      </Button>
      <If when={tool().diff.length}>
        <DiffViewCard files={() => tool().diff} layout={() => store.settings().diffLayout} />
      </If>
      <If when={tool().status === "error" && props.row.failureHint()}>
        <Button
          {...buttonLook("ghost", { style: { alignSelf: "flex-start" } })}
          onPress={props.row.onTrajectory}
        >
          <Text style={buttonLabel("ghost")}>
            {localized(lang(), "View trajectory · ctrl+t", "查看轨迹 · ctrl+t")}
          </Text>
        </Button>
      </If>
    </View>
  );
}

// Reveal only newly arrived suffixes. Loading history, editing an earlier
// answer or switching sessions should never animate an entire old response.
function displayStream(source: () => string, live: () => boolean, identity: () => string, enabled: () => boolean) {
  type Frame = { target: string; id: string; at: number; tick: number };
  const ticks = signal(0);
  const frame = computed((previous: Frame | undefined): Frame => {
    const target = source();
    const id = identity();
    const tick = ticks();
    if (
      !enabled() ||
      !previous ||
      previous.id !== id ||
      !target.startsWith(previous.target) ||
      (!live() && previous.at === previous.target.length)
    ) {
      return { target, id, tick, at: target.length };
    }
    const at = tick === previous.tick ? previous.at : revealEnd(target, previous.at);
    return { target, id, tick, at };
  });
  // Keep a single clock running while tokens arrive faster than the display.
  const revealing = computed(() => frame().at < frame().target.length);
  effect(() => {
    if (!revealing()) return;
    const timer = setInterval(() => ticks.update((n) => n + 1), 1000 / 30);
    return () => clearInterval(timer);
  });
  return computed(() => frame().target.slice(0, frame().at));
}

function AssistantMessage(props: { row: RowProps; item: () => TranscriptItem; text: () => string; body: () => string }) {
  const { store } = props.row;
  const item = props.item;
  const label = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const visible = displayStream(props.body, () => item().streaming, () => item().id, () => store.settings().smoothStreaming);
  const metadata = computed(() => {
    const when = new Date(item().timestamp);
    const hour = when.getHours();
    const time = `${String(hour % 12 || 12).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
    return [time, item().model || store.transcript().model, item().isFinalAnswer ? label("Final answer", "最终答复") : ""].filter(Boolean).join(" · ");
  });
  async function copy() {
    try {
      const result = await writeClipboard(store, props.text());
      if (result === "failed") store.showNotice(label("Copy", "复制"), label("Clipboard unavailable", "剪贴板不可用"), "error");
      else store.showNotice(label("Copy", "复制"), result === "written" ? label("Copied", "已复制") : label("Sent to terminal clipboard", "已请求终端复制"), "info");
    } catch (error) {
      store.showNotice(label("Copy", "复制"), String(error), "error");
    }
  }
  return (
    <View>
      <If when={store.verboseTranscript() && !item().streaming}>
        <View class="flex-row justify-end gap-2">
          <Text class={muted} style={{ numberOfLines: 1, flexShrink: 1 }}>
            {metadata()}
          </Text>
          <Button {...buttonLook("ghost")} onPress={() => store.quotedText.set(props.text())}>
            <Text style={buttonLabel("ghost")}>{label("Quote", "引用")}</Text>
          </Button>
          <Button {...buttonLook("ghost")} onPress={copy}>
            <Text style={buttonLabel("ghost")}>{label("Copy", "复制")}</Text>
          </Button>
        </View>
      </If>
      <View class="flex-row items-start">
        <Text class={plain} style={indent}>●</Text>
        <MarkdownView class="flex-1" markdown={markdownForDisplay(visible(), item().streaming, label("Incomplete link", "链接不完整"))}
          options={{ streaming: item().streaming, math: store.settings().mathRendering !== "source", images: false }}
          classes={{ root: plain, heading: "font-bold text-foreground", link: "text-foreground underline", code: "text-foreground font-mono" }}
          codeBlockActions={[{ id: "copy", label: label("Copy code", "复制代码") }]}
          contextMenu={[{ id: "copy" }, { id: "quote", label: label("Quote", "引用") }, { id: "copyMessage", label: label("Copy message", "复制消息") }]}
          onContextMenuSelect={(event) => {
            if (event.id === "quote") store.quotedText.set(props.text());
            if (event.id === "copyMessage") void copy();
          }} />
      </View>
    </View>
  );
}

function HistoryImage(props: {
  row: RowProps; file: () => AttachmentRef; index: () => number;
  selected: () => number; select: (index: number) => void; step?: (delta: number) => void;
}) {
  const { row, file } = props;
  const { store } = row;
  const { src, failed, retry } = attachmentSource(store, file);
  const key = () => JSON.stringify(["image", store.activeSessionId(), row.entry().id, file().id, props.index()]);
  const inspecting = () => props.selected() === props.index();
  const open = () => row.isExpanded(key());
  const width = () => Math.max(1, Math.min(row.columns() - 2, open() ? 96 : 32)) * CELL_WIDTH;
  const height = () => {
    const ratio = (file().height || 3) / (file().width || 4);
    return Math.max(2, Math.min(open() ? 24 : 8, Math.round(width() * ratio / CELL_HEIGHT))) * CELL_HEIGHT;
  };
  const label = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const action = () => failed() ? label("Retry", "重试") : !src() ? label("Loading…", "加载中…")
    : open() ? label("Collapse", "收起") : label("Expand", "展开");
  return (
    <View>
      <Button
        testID={`tui-attachment-image-${file().id}`}
        focusable={false}
        expanded={open()}
        {...disclosureTriggerLook()}
        accessibilityLabel={`${action()} · ${file().name || file().mediaType}`}
        onPress={() => { if (failed()) retry(); else if (src()) row.toggle(key()); }}>
        <View class="flex-1">
          <Text class={muted} style={single}>
            {`${action()} · ${file().name || file().mediaType}`}
          </Text>
          <If when={!!src() && !failed()}>
            <Image testID={`tui-attachment-preview-${file().id}`} src={src()} onError={() => failed.set(true)} style={{ width: width(), height: height(), objectFit: "contain" }} />
          </If>
        </View>
      </Button>
      <If when={!!src() && !failed()}>
        <Button
          testID={`tui-inspect-image-${file().id}`}
          focusable
          {...buttonLook("ghost", { style: { alignSelf: "flex-start" } })}
          onPress={() => props.select(props.index())}
        >
          <Text style={buttonLabel("ghost")}>
            {label("Preview · Zoom / Original", "预览 · 缩放 / 原图")}
          </Text>
        </Button>
        <If when={inspecting()}><ImageInspector store={store} src={src} close={() => props.select(-1)} step={props.step} /></If>
      </If>
    </View>
  );
}

function ContentRow(props: { row: RowProps; entry: () => Extract<FeedRow, { kind: "content" }> }) {
  const { store } = props.row;
  const item = () => props.entry().item;
  const galleryKey = computed(() => JSON.stringify([store.activeSessionId(), props.entry().id,
    (item().attachments ?? []).map(file => [file.id, file.mediaType, file.sizeBytes])]));
  const selected = linkedSignal((): number => { galleryKey(); store.overlay(); return -1; });
  const gallery = computed(() => (item().attachments ?? []).flatMap((file, i) => isSessionImage(file) ? [i] : []));
  const step = (delta: number) => {
    const next = gallery()[gallery().indexOf(selected()) + delta];
    if (next !== undefined) selected.set(next);
  };
  const text = computed(() => item().role === "assistant" ? assistantText(item()) : cleanText(item().text));
  const folded = computed(() => foldLines(text(), n => foldMarker(store, n), item().role === "assistant"));
  const foldable = () => folded() !== text();
  const expanded = () => store.verboseTranscript() || props.row.isExpanded(props.entry().id);
  const body = () => expanded() ? text() : folded();
  return (
    <View style={{ gap: CELL_HEIGHT }}>
      <If when={!!text().trim()}>
        <View
          role={foldable() ? "button" : undefined}
          accessibilityState={foldable() ? { expanded: expanded() } : undefined}
          onPress={foldable() ? () => props.row.toggle(props.entry().id) : undefined}
        >
          <If when={item().role === "user"}>
            <UserPrompt text={body} />
          </If>
          <If when={item().role === "assistant"}>
            <AssistantMessage row={props.row} item={item} text={text} body={body} />
          </If>
          <If when={item().role !== "assistant" && item().role !== "user"}>
            <Text class={muted}>{body()}</Text>
          </If>
        </View>
      </If>
      <Each of={item().attachments} key="index">
        {(file, index) => (
          <If when={isSessionImage(file())} else={
            <Button
              testID={`tui-attachment-file-${file().id}`}
              focusable
              {...buttonLook("ghost", { style: { alignSelf: "flex-start" } })}
              onPress={() => props.row.onOpenFile?.(file().name, messageFile(store, item(), index()))}
            >
              <Text style={buttonLabel("ghost")}>{cleanText(`⧉ ${[file().name, file().mediaType].filter(Boolean).join(" · ")}`)}</Text>
            </Button>
          }>
            <HistoryImage row={props.row} file={file} index={index} selected={selected} select={i => selected.set(i)} step={gallery().length > 1 ? step : undefined} />
          </If>
        )}
      </Each>
      <Each of={item().dshUiBlocks} key="index">{(block) => <DshUiCard store={store} block={block} />}</Each>
      <Each of={item().dshAppBlocks} key="index">{(block) => <Text class={muted}>{cleanText(block())}</Text>}</Each>
    </View>
  );
}

export function TranscriptRow(props: RowProps) {
  const label = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const content = computed(() => { const row = props.entry(); return row.kind === "content" ? row : null; });
  const thought = computed(() => { const row = props.entry(); return row.kind === "thought" ? row : null; });
  const tool = computed(() => { const row = props.entry(); return row.kind === "tool" ? row : null; });
  const jobs = computed(() => { const row = props.entry(); return row.kind === "jobs" ? row : null; });
  const jobsOpen = () => props.store.verboseTranscript() || props.isExpanded(props.entry().id);
  const question = computed(() => { const row = props.entry(); return row.kind === "question" ? row : null; });
  const notice = computed(() => {
    const row = props.entry();
    if (row.kind !== "notice") return null;
    if (row.reason === "aborted" || row.reason === "interrupted") {
      const backend = props.store.transcript().backend || "DeepSeek";
      return label(`Interrupted · What should ${backend} do instead?`, `已打断 · 接下来想让 ${backend} 做什么？`);
    }
    return label(`Turn ended: ${cleanText(row.reason)}`, `轮次结束：${cleanText(row.reason)}`);
  });
  const summary = computed(() => {
    const row = props.entry();
    if (row.kind !== "summary") return null;
    const info = usage(row.ledger, label("cache read", "缓存 读"));
    if (row.ledger.outcome === "interrupted") return `${info} · ${label("interrupted", "已中断")}`;
    if (row.ledger.outcome === "error") return `${info} · ${label("unfinished", "未完成")}`;
    return info;
  });
  return (
    <View>
      <If when={content()}>{(entry) => <ContentRow row={props} entry={entry} />}</If>
      <If when={thought()}>{(entry) => <Thinking row={props} entry={entry} />}</If>
      <If when={tool()}>{(entry) => <ToolMessage row={props} entry={entry} />}</If>
      <If when={jobs()}>
        {(entry) => (
          <Collapsible
            open={jobsOpen()}
            content={
              <Each of={entry().members} key={(member) => member.id}>
                {(member) => <ToolMessage row={props} entry={member} />}
              </Each>
            }
          >
            <Button
              testID="tui-job-group"
              focusable={false}
              expanded={jobsOpen()}
              {...disclosureTriggerLook()}
              onPress={() => props.toggle(entry().id)}
            >
              <Text class="flex-1">{`${entry().members.length} ${label("background jobs", "个后台任务")} · ${entry().members.length - entry().failed - entry().killed} ${label("completed", "完成")} · ${entry().failed} ${label("failed", "失败")} · ${entry().killed} ${label("stopped", "停止")}`}</Text>
            </Button>
          </Collapsible>
        )}
      </If>
      <If when={question()}>
        {(entry) => (
          <View>
            <Text class={plain}>{entry().error !== undefined
              ? entry().error || label("Questionnaire failed", "问卷失败")
              : label(`📋 Questionnaire answered · ${entry().total} questions`, `📋 问卷已答 · ${entry().total} 题`)}</Text>
            <Each of={entry().lines} key="index">{(line) => <Text class={muted}>{line()}</Text>}</Each>
          </View>
        )}
      </If>
      <If when={notice()}><Text class={muted} style={single}>{notice()}</Text></If>
      <If when={summary()}><Text class={muted} style={{ numberOfLines: 1, textAlign: "right" }}>{summary()}</Text></If>
    </View>
  );
}
