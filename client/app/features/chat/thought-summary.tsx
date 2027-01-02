// Adapted for NSH from zai-org/ZCode 82a618d, reasoning-streaming-auto-collapse (Apache-2.0).
import {
  Animated,
  computed,
  createAnimatedValue,
  effect,
  lifecycle,
  reduceMotion,
  Scroll,
  signal,
  Text,
  View,
  type ScrollRef,
} from "nsh";
import { colors, Icon } from "../../../components/gallery-ui";
import { WorkingText } from "./chat-loading";

type Line = { start: number; text: string };
type Roll = { current: Line; previous?: Line; queue: Line[]; until: number };

function SummaryLine(p: { text: string }) {
  const width = signal(0),
    content = signal(0);
  let scroll: ScrollRef | undefined;
  function follow() {
    if (content() > width()) scroll?.scrollToEnd({ animated: false });
  }
  return (
    <Scroll
      horizontal
      scrollbar={false}
      ref={(ref) => {
        scroll = ref;
      }}
      onLayout={(e) => {
        width.set(e.bounds.size.width);
        follow();
      }}
      style={{
        height: 21,
        flexShrink: 0,
        pointerEvents: "none",
        minWidth: 0,
        maskImage:
          content() > width()
            ? "linear-gradient(to right, transparent, black 16px, black calc(100% - 16px), transparent)"
            : undefined,
      }}
    >
      <View
        onLayout={(e) => {
          content.set(e.bounds.size.width);
          follow();
        }}
      >
        <Text style={{ fontSize: 14, lineHeight: 21, numberOfLines: 1, color: colors.muted }}>
          {p.text}
        </Text>
      </View>
    </Scroll>
  );
}

function Preview(p: { text: string }) {
  const latest = computed(() => {
    const text = p.text.trimEnd();
    const start = text.lastIndexOf("\n") + 1;
    return { start, text: text.slice(start).trimStart() };
  });
  const tick = signal(0);
  const roll = computed<Roll>((prev) => {
    tick();
    const line = latest();
    const now = performance.now();
    if (
      !prev ||
      reduceMotion() ||
      lifecycle() === "background" ||
      line.start < prev.current.start ||
      (prev.until && now > prev.until + 500)
    )
      return { current: line, queue: [], until: 0 };
    if (line.start === prev.current.start) return { ...prev, current: line, queue: [] };
    // Coalesce tokens on the same line. Keep at most two newer lines during a roll.
    const pending = prev.queue.filter((item) => item.start < line.start);
    pending.push(line);
    if (now < prev.until) return { ...prev, queue: pending.slice(-2) };
    return { current: pending.shift()!, previous: prev.current, queue: pending, until: now + 800 };
  });
  const until = computed(() => (roll().queue.length ? roll().until : 0));
  effect(() => {
    if (!until()) return;
    const timer = setTimeout(
      () => tick.update((value) => value + 1),
      Math.max(0, until() - performance.now()),
    );
    return () => clearTimeout(timer);
  });
  const offset = createAnimatedValue(0);
  const previous = computed(() => roll().previous);
  effect(() => {
    if (!previous()) return;
    const move = Animated.keyframes(offset, { keyframes: [21, 0], duration: 300 });
    void move.start();
    return () => move.reset();
  });
  return (
    <View style={{ minWidth: 0, flexShrink: 1, height: 21, overflow: "hidden" }}>
      <View style={{ translate: [0, offset] }}>
        <If when={!!previous()}>
          <View
            accessibilityElementsHidden
            style={{ position: "absolute", bottom: 21, left: 0, right: 0 }}
          >
            <SummaryLine text={previous()!.text} />
          </View>
        </If>
        <SummaryLine text={roll().current.text} />
      </View>
    </View>
  );
}

export function ThoughtSummary(p: {
  text: string;
  open: boolean;
  zh: boolean;
  live: boolean;
  since?: number;
  duration?: number;
}) {
  const initial = Date.now();
  const start = p.since && p.since > 0 ? p.since : initial;
  const now = signal(initial);
  const summary = () => p.live && !p.open;
  effect(() => {
    if (!p.live || lifecycle() === "background") return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  const duration = () => {
    const ms = !p.live && p.duration != null ? p.duration : now() - start;
    const seconds = Math.max(1, Math.floor(ms / 1000));
    return p.zh ? `持续了 ${seconds} 秒` : `${seconds} second${seconds === 1 ? "" : "s"}`;
  };
  return (
    <View
      testID="chat-thought-summary"
      style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0, flexShrink: 1 }}
    >
      <If
        when={summary()}
        else={
          <Text style={{ fontSize: 14, fontWeight: "600", color: colors.muted }}>
            {p.zh ? "思考" : "Thought"}
          </Text>
        }
      >
        <WorkingText text={p.zh ? "正在思考" : "Thinking"} />
      </If>
      <Text style={{ color: colors.faint, fontSize: 14 }}>·</Text>
      <If
        when={summary()}
        else={<Text style={{ fontSize: 14, color: colors.muted }}>{duration()}</Text>}
      >
        <Preview text={p.text} />
      </If>
      <Icon name={p.open ? "chevron-down" : "chevron"} size={13} tint={colors.faint} />
    </View>
  );
}
