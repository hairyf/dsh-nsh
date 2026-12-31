// DS Bot e818174f1 client/activity-row.js and mobile/screens/chat/action-row.tsx.
// Copyright 2026 Fei2411 and contributors (Apache-2.0). NSH gallery native keyframes.
import { Animated, computed, createAnimatedValue, Easing, effect, linkedSignal, platform, reduceMotion, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { alpha, colors, isDark } from "../../../../../client/components/gallery-ui";
import { t } from "../../notice/i18n";
import { Avatar } from "../avatar/avatar";
import type { ConversationProps } from "../contracts";
import { withLocale } from "./conversation-text";
import { elapsedLabel, replyStatus, transition, type Activity, type Display, type Speaker } from "./reply-status";
import { GroupActivity } from "../details/group-activity";

const ink = () => isDark() ? "#f2f2f2" : "#141414";
export function createReplyActivity(p: Pick<ConversationProps, "chat" | "page">) {
  const locale = computed(() => p.chat.t("zh", "en") === "zh" ? "zh" as const : "en" as const);
  const owner = computed(() => JSON.stringify([p.chat.scope, p.chat.target.kind, p.chat.target.id, p.page?.sessionId || p.chat.target.sessionId]));
  const progress = computed(() => {
    if (!platform.desktop || p.chat.target.kind !== "bot") return "";
    const work = p.chat.team.work?.bots?.[p.chat.target.id];
    if (work?.roomId || !/waiting on (?:\d+ )?subagent/i.test(work?.note ?? "")) return "";
    const session = p.page?.sessionId || p.chat.target.sessionId;
    const tail = p.page?.items.findLast(item => item.kind !== "steps" && (!item.sessionId || item.sessionId === session));
    return tail?.kind === "bot" && tail.live ? JSON.stringify([owner(), tail.id, tail.seq, tail.time, tail.text?.length, tail.texts?.map(text => text.length)]) : "";
  });
  const paused = linkedSignal(() => { progress(); return false; });
  effect(() => {
    if (!progress()) return;
    const timer = setTimeout(() => paused.set(true), 3000);
    return () => clearTimeout(timer);
  });
  const status = computed(() => withLocale(locale(), () => replyStatus(p.chat.team, p.chat.target, p.page, platform.desktop, paused())));
  const tick = signal(0);
  const state = computed<Activity>(prev => {
    tick();
    return transition(prev, owner(), status(), Date.now(), platform.desktop, reduceMotion(), locale());
  });
  effect(() => {
    const due = state().due;
    if (due === undefined) return;
    const timer = setTimeout(() => tick.set(tick() + 1), Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  });
  const selection = linkedSignal<Speaker | undefined>(() => { owner(); return undefined; });
  return {
    chat: p.chat, state, selection,
    speakers: () => status().speakers ?? [],
    canStop: computed(() => status().canStop),
    visible: computed(() => !!state().shown || !!status().speakers?.length),
    title: (name: string) => withLocale(locale(), () => t("View {name}’s group activity", { name })),
  };
}
type Props = { activity: ReturnType<typeof createReplyActivity> };
export function ReplyActivityDialog(p: Props) {
  const { chat, selection } = p.activity;
  return <Each of={selection() ? [selection()!] : []} key={s => s.bot.id}>{s =>
    <GroupActivity chat={chat} speaker={s()} close={() => selection.set(undefined)} />}
  </Each>;
}

// Whole-second boundaries are relative to the server turn, not to when the cell was mounted.
export function Elapsed(p: { since: number; dot?: boolean; memberColor?: string }) {
  const now = linkedSignal(() => { void p.since; return Date.now(); });
  effect(() => {
    const delta = now() - p.since;
    const timer = setTimeout(() => now.set(Date.now()), 1000 - ((delta % 1000) + 1000) % 1000);
    return () => clearTimeout(timer);
  });
  return (
    <Text
      testID={p.memberColor ? undefined : "bot-reply-elapsed"}
      style={{
        marginLeft: p.memberColor ? 4 : p.dot ? 6 : 0,
        fontSize: 12,
        lineHeight: p.memberColor ? 16 : 22,
        color: p.memberColor ?? alpha(ink(), 0.36),
        numberOfLines: 1,
      }}
    >
      {`${p.dot ? "· " : ""}${elapsedLabel(Math.max(1000, now() - p.since))}`}
    </Text>
  );
}
function Shimmer(p: { text: string; fading?: boolean }) {
  const desktop = platform.desktop;
  const phase = createAnimatedValue(1), width = signal(0);
  const font = { fontSize: 14, lineHeight: desktop ? 22 : 20, numberOfLines: 1 } as const;
  effect(() => {
    if (reduceMotion() || p.fading) return;
    // The desktop CSS repeats a 200% background twice in 2.2s (60 steps).
    const loop = Animated.keyframes(phase, desktop
      ? { keyframes: [-1, 1], duration: 1100, easing: Easing.steps(30), iterations: "infinite" }
      : { keyframes: [0.35, 1], duration: 900, direction: "alternate", iterations: "infinite" });
    void loop.start();
    return () => loop.reset();
  });
  // Move the mask and counter-translate its shaped text on the native compositor.
  return <View onLayout={e => width.set(e.bounds.size.width)} style={{ minWidth: 0, flexShrink: 1, overflow: "hidden" }}>
    <Text testID="bot-reply-label" accessibilityLiveRegion="polite" style={{ ...font, color: alpha(ink(), desktop && !reduceMotion() ? 0.4 : 0.6), opacity: desktop ? 1 : phase }}>{p.text}</Text>
    <If when={desktop && !reduceMotion() && width() > 0}>
      <View accessibilityElementsHidden style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, pointerEvents: "none", maskImage: "linear-gradient(to right, transparent 0%, black 70%, transparent 100%)", translate: [phase.mul(width()), 0] }}>
        <Text style={{ ...font, color: ink(), translate: [phase.mul(-width()), 0] }}>{p.text}</Text>
      </View>
    </If>
  </View>;
}
function ActionRow(p: { entry: Display; fading: boolean; chat: ConversationProps["chat"] }) {
  const desktop = platform.desktop;
  return <View testID="bot-reply-activity" style={{
    flexDirection: "row", alignItems: "center", height: 36, minWidth: 0,
    paddingLeft: desktop ? 8 : 12, paddingRight: desktop ? 4 : 12, gap: desktop ? 12 : 8,
    opacity: p.fading ? 0 : 1, transitionDuration: reduceMotion() ? 0 : desktop ? 140 : 150, transitionProperty: "opacity",
    pointerEvents: p.fading ? "none" : "auto",
  }}>
    <Avatar target={p.entry.bot} team={p.chat.team} size={28} state={p.entry.state} live main={false} badge={false} />
    <View style={{ flexDirection: "row", flexShrink: 1, minWidth: 0, alignItems: "center" }}>
      <Shimmer text={p.entry.text} fading={p.fading} />
      <If when={desktop && p.entry.since > 0}><Elapsed since={p.entry.since} dot /></If>
    </View>
  </View>;
}
export function ReplyActivity(p: Props) {
  const { chat, state, selection, speakers, title } = p.activity;
  return <View>
    <Each of={state().shown ? [state().shown!] : []} key={() => "activity"}>{entry =>
      <ActionRow entry={entry()} fading={!!state().fading} chat={chat} />}
    </Each>
    <Each of={speakers()} key={s => s.bot.id}>{s =>
      <Button testID={`bot-speaking-${s().bot.id}`} accessibilityLabel={`${s().label} · ${title(s().bot.name)}`} onPress={() => selection.set(s())}
        style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", maxWidth: "100%", gap: 10, marginTop: 8, marginLeft: 2, marginBottom: 4, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 8 }} hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}>
        <Avatar target={s().bot} size={22} state={s().state} main={false} badge={false} />
        <Shimmer text={s().label} />
      </Button>}
    </Each>
  </View>;
}
