import { PathLabel } from "./path-label";
import { computed, fontScale, reduceMotion, signal, Text, View, type ViewRef } from "nsh";
import { Button as BaseButton, DiffView, type DiffViewRef } from "nsh/base";
import type { AppSettings, DiffFileView, DiffLine } from "../../shared/domain-types";
import { diffCounts } from "../../shared/diff-counts";
import { diffViewStyles } from "../gallery-ui/look/workspace";
import { colors, Icon, RoundButton, terminal, TERMINAL_ROW } from "../gallery-ui/index";

type Layout = () => AppSettings["diffLayout"];

// The transcript stores unprefixed lines. apply_patch may give only an anchor
// (`@@ function`) or no header at all; DiffView expects unified hunk ranges.
export function patchFor(lines: DiffLine[]) {
  const patch: string[] = [];
  let cursor = 0;
  while (cursor < lines.length) {
    const header = lines[cursor].kind === "hunk" ? lines[cursor++].text : "";
    const start = cursor;
    let oldStart: number | null = null;
    let newStart: number | null = null;
    let oldCount = 0;
    let newCount = 0;
    while (cursor < lines.length && lines[cursor].kind !== "hunk") {
      const line = lines[cursor++];
      oldStart ??= line.oldLine;
      newStart ??= line.newLine;
      if (line.kind !== "add") oldCount++;
      if (line.kind !== "del") newCount++;
    }
    if (start === cursor) continue;
    const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(header);
    const old = range ? Number(range[1]) : oldStart ?? Math.max(0, (newStart ?? 1) - 1);
    const next = range ? Number(range[2]) : newStart ?? Math.max(0, (oldStart ?? 1) - 1);
    const anchor = range ? range[3] : header.slice(2);
    patch.push(`@@ -${old},${oldCount} +${next},${newCount} @@${anchor}`);
    for (let i = start; i < cursor; i++) {
      const { kind, text } = lines[i];
      patch.push((kind === "add" ? "+" : kind === "del" ? "-" : " ") + text);
    }
  }
  return { text: patch.join("\n") + "\n", rows: patch.length };
}

function FileDiff(props: { file: () => DiffFileView; layout: Layout }) {
  let container: ViewRef | undefined;
  const width = signal(0);
  const open = signal(true);
  const patch = computed(() => patchFor(props.file().lines));
  const layout = () => props.layout() === "auto" ? (width() >= 760 ? "split" : "unified") : props.layout();
  const count = signal(0);
  const index = signal(0);
  let diff: DiffViewRef | undefined;
  function go(to: number) {
    index.set(to);
    diff?.goToHunk(to);
  }
  return (
    <View
      ref={(node) => {
        container = node;
      }}
      class="overflow-hidden rounded-[12px] bg-card"
      style={{ flexShrink: 0, minWidth: 0, maxWidth: "100%" }}
      onLayout={({ bounds }) => width.set(bounds.size.width)}
    >
      <View class="flex-row items-center gap-2 px-3">
        <BaseButton onPress={() => { if (!reduceMotion()) container?.animateLayout({ type: "easeInEaseOut", duration: 180 }); open.set(!open()); }} disabled={!patch().rows}
          expanded={open()} class="flex-1 flex-row items-center gap-2 py-2">
          <If when={patch().rows > 0} else={<Text class="text-xs text-muted-foreground">{props.file().status}</Text>}>
            <If when={!terminal} else={<Text class="text-muted-foreground">{open() ? "v" : ">"}</Text>}>
              <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
                <Icon name={open() ? "chevron-down" : "chevron"} size={14} tint={colors.muted} />
              </View>
            </If>
          </If>
          <If when={!terminal} else={<Text class="flex-1 font-mono text-sm text-foreground">{props.file().path}</Text>}>
            <View style={{ flex: 1, minWidth: 0 }}><PathLabel path={props.file().path} passive /></View>
          </If>
          <If when={diffCounts(props.file().additions, props.file().deletions)}>
            {counts => <Text class="text-xs text-muted-foreground tabular-nums">{counts()}</Text>}
          </If>
        </BaseButton>
        <If when={open() && count() > 1}>
          <RoundButton icon="arrow-up" title="Prev" label="Previous hunk" size={26} variant="secondary" disabled={!index()} onPress={() => go(index() - 1)} />
          <Text class="text-xs text-muted-foreground">{`${index() + 1}/${count()}`}</Text>
          <RoundButton icon="arrow-down" title="Next" label="Next hunk" size={26} variant="secondary" disabled={index() >= count() - 1} onPress={() => go(index() + 1)} />
        </If>
      </View>
      <If when={open() && patch().rows > 0}>
        <DiffView ref={(r) => { diff = r; index.set(0); }} patch={patch().text} language={props.file().path}
          layout={layout() === "split" ? "split" : "unified"} indicators="classic" highlighting lineNumbers inline="wordAlt" styles={diffViewStyles()}
          onStatsChange={({ stats }) => { count.set(stats.hunks); index.set(0); }}
          style={{ flexShrink: 0, maxWidth: "100%", maxHeight: terminal ? 15 * TERMINAL_ROW : 400 * fontScale() }} />
      </If>
    </View>
  );
}

export function DiffViewCard(props: { files: () => DiffFileView[]; layout: Layout }) {
  return (
    <View testID="diff-files" class="gap-2" style={{minWidth:0,maxWidth:"100%"}}>
      <Each of={props.files()} key={(file, i) => `${i}:${file.path}`}>
        {(file) => <FileDiff file={file} layout={props.layout} />}
      </Each>
    </View>
  );
}
