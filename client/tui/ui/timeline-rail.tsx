import { Button } from "nsh/base";
import { computed, Text, View, windowSize } from "nsh";
import type { TranscriptItem } from "../../shared/domain-types";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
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
  function seek(turn?: Prompt) {
    if (!turn) return;
    if (props.onSeek) props.onSeek(turn);
    else props.onSelectTurn(turn.turn);
  }
  function step(direction: "up" | "down") {
    if (props.targets) return props.targets()[direction];
    return turns()[active() + (direction === "up" ? -1 : 1)];
  }
  const rowStyle = { height: CELL_HEIGHT, flexShrink: 0 };
  const arrow = (direction: "up" | "down") => (
    <Button focusable={false} style={rowStyle} onPress={() => seek(step(direction))} disabled={!step(direction)}>
      <Text class="text-muted-foreground">{direction === "up" ? " ▴" : " ▾"}</Text>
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
                selected={active() === geo().start + index()}
                tooltip={
                  props.hoverEnabled?.() === false ? undefined : (
                    <Text style={{ numberOfLines: 2 }}>{tick().preview}</Text>
                  )
                }
              >
                <Text>{active() === geo().start + index() ? "━━" : " ─"}</Text>
              </Button>
            )}
          </Each>
          {arrow("down")}
        </View>
      )}
    </If>
  );
}
