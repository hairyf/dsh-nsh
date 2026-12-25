import { Button } from "nsh/base";
import { cleanup, computed, effect, signal, Text, View, windowSize } from "nsh";
import type { TranscriptItem } from "../../../shared/domain-types";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { cellWidth } from "../utils/cells";
import { prompts, RAIL_COLUMNS, railWindow, type Prompt, type timelineTargets } from "../messages/transcript-model";

export function TimelineRail(props: {
  items: () => TranscriptItem[];
  selectedTurn: () => number | null;
  onSelectTurn: (turn: number) => void;
  turns?: () => Prompt[];
  targets?: () => ReturnType<typeof timelineTargets>;
  onSeek?: (prompt: Prompt) => void;
  columns?: () => number;
  viewport?: () => number;
  scrollTop?: () => number;
  maxScroll?: () => number;
  hoverEnabled?: () => boolean;
  onScrollBy?: (points: number) => void;
}) {
  const turns = computed(() => props.turns?.() ?? prompts(props.items()));
  const columns = () => props.columns?.() ?? Math.floor(windowSize().width / CELL_WIDTH);
  const rows = () => Math.floor((props.viewport?.() ?? windowSize().height) / CELL_HEIGHT);
  const active = computed(() => {
    const anchor = props.targets?.().active;
    if (anchor) return turns().indexOf(anchor);
    const selected = props.selectedTurn();
    return turns().findIndex((t) => t.turn === selected);
  });
  const geometry = computed(() => {
    if (props.maxScroll && props.maxScroll() <= 0) return null;
    return railWindow(turns().length, columns(), rows(), active(),
      props.maxScroll ? (props.scrollTop?.() ?? 0) >= props.maxScroll() : active() === turns().length - 1);
  });
  const ticks = computed(() => {
    const geo = geometry();
    return geo ? turns().slice(geo.start, geo.end) : [];
  });
  const hover = signal<string | null>(null);
  const preview = signal<string | null>(null);
  let dwell: number | undefined;
  function clear() {
    clearTimeout(dwell);
    hover.set(null);
    preview.set(null);
  }
  function enter(id: string) {
    clear();
    hover.set(id);
    dwell = setTimeout(() => preview.set(id), 120);
  }
  cleanup(() => clearTimeout(dwell));
  effect(() => {
    props.scrollTop?.();
    props.hoverEnabled?.();
    clear();
  });
  function seek(turn?: Prompt) {
    if (!turn) return;
    clear();
    if (props.onSeek) props.onSeek(turn);
    else props.onSelectTurn(turn.turn);
  }
  function step(direction: "up" | "down") {
    if (props.targets) return props.targets()[direction];
    return turns()[active() + (direction === "up" ? -1 : 1)];
  }
  const card = computed(() => {
    const id = preview();
    const geo = geometry();
    if (!id || !geo || props.hoverEnabled?.() === false) return null;
    const index = ticks().findIndex((t) => t.id === id);
    const text = ticks()[index]?.preview;
    if (!text) return null;
    const budget = Math.min(32, Math.max(16, Math.floor((columns() - RAIL_COLUMNS) / 2)));
    const width = cellWidth(text);
    const height = width > budget ? 4 : 3;
    if (height > rows()) return null;
    return {
      text,
      width: (Math.min(width, budget) + 4) * CELL_WIDTH,
      top: Math.max(0, Math.min(geo.top + 1 + index - Math.floor(height / 2), rows() - height)) * CELL_HEIGHT,
    };
  });
  const rowStyle = { height: CELL_HEIGHT, flexShrink: 0 };
  const arrow = (direction: "up" | "down") => (
    <Button focusable={false} style={rowStyle} onPress={() => seek(step(direction))} disabled={!step(direction)}>
      <Text class="text-xs font-mono text-muted-foreground hover:text-foreground">{direction === "up" ? " ▴" : " ▾"}</Text>
    </Button>
  );
  return (
    <If when={geometry()}>
      {(geo) => (
        <View testID="tui-timeline-rail" style={{ width: RAIL_COLUMNS * CELL_WIDTH, flexShrink: 0, height: "100%" }}
          onWheel={(event) => props.onScrollBy?.(event.delta.y * (event.deltaMode === "lines" ? CELL_HEIGHT * 3 : 1))}>
          <View style={{ height: geo().top * CELL_HEIGHT, flexShrink: 0 }} />
          {arrow("up")}
          <Each of={ticks()} key={(tick) => tick.id}>
            {(tick, index) => (
              <Button focusable={false} style={rowStyle} onPress={() => seek(tick())} accessibilityLabel={tick().preview}
                onMouseEnter={() => enter(tick().id)} onMouseLeave={clear}>
                <Text class={active() === geo().start + index() || hover() === tick().id
                  ? "font-mono text-xs text-foreground" : "font-mono text-xs text-muted-foreground"}>
                  {active() === geo().start + index() ? "━━" : hover() === tick().id ? "──" : " ─"}
                </Text>
              </Button>
            )}
          </Each>
          {arrow("down")}
          <If when={card()}>
            {(value) => (
              <View class="absolute rounded border border-border bg-background px-2" style={{
                right: (RAIL_COLUMNS + 1) * CELL_WIDTH, width: value().width, top: value().top, pointerEvents: "none",
              }}>
                <Text style={{ numberOfLines: 2 }} class="text-xs font-mono text-foreground">{value().text}</Text>
              </View>
            )}
          </If>
        </View>
      )}
    </If>
  );
}
