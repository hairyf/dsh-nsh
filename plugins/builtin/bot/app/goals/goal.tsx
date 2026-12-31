// Adapted from DS-Bot e818174f1 src/client/{goal,header,icons}.js (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH owns disclosure and input.
import { Image, reduceMotion, Text, View, type Signal } from "nsh";
import { Button, Collapsible, Progress } from "nsh/base";
import { alpha, colors, Icon } from "../../../../../client/components/gallery-ui";
import { feedback } from "../../../../../client/app/features/sessions/controls";
import { Avatar } from "../avatar/avatar";
import type { ChatProps } from "../contracts";
import type { GoalView } from "./goal-model";
import { GoalPanel } from "./goal-panel";
export { goalFor } from "./goal-model";

const FACES_MAX = 4;
const accent = "#4d6bfe",
  green = "#00c972",
  star = "#ff9800";
const row = { flexDirection: "row", alignItems: "center" } as const;
const secondary = () => ({ fontSize: 12, lineHeight: 16, color: alpha(colors.text, 0.6) });
// icons.js: GoalIcon, rendered as an image like the other DS Bot marks.
const goalIcon =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="${accent}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15.1 8.8A6.5 6.5 0 1 1 11.2 4.9"/><path d="M9 8a3 3 0 1 0 0 6 3 3 0 1 0 0-6"/><path d="M9 11l7.5-7.5"/><path d="M14.6 2.8v2.6h2.6"/></svg>`,
  );

// Keep both labels mounted so changing the label never resizes the capsule.
function swap(visible: boolean) {
  return {
    opacity: visible ? 1 : 0,
    filter: visible || reduceMotion() ? "none" : "blur(4px)",
    transitionProperty: "opacity, filter",
    transitionDuration: reduceMotion() ? 0 : 180,
    transitionTimingFunction: "ease",
  } as const;
}
export function GoalTitle(p: { view: GoalView; name?: string }) {
  return (
    <View style={{ ...row, flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 8 }}>
      <View style={{ ...row, flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 6 }}>
        <Image
          src={goalIcon}
          style={{ width: 14, height: 14, flexShrink: 0, ...swap(p.name === undefined) }}
        />
        <Text
          testID="bot-goal-title"
          style={{
            ...swap(p.name === undefined),
            fontSize: 14,
            lineHeight: 20,
            fontWeight: "500",
            color: colors.text,
            numberOfLines: 1,
            flexShrink: 1,
            minWidth: 0,
          }}
        >
          {p.view.title}
        </Text>
        <Text
          style={{
            ...swap(p.name !== undefined),
            position: "absolute",
            left: 0,
            right: 0,
            fontSize: 14,
            lineHeight: 20,
            fontWeight: "500",
            color: colors.text,
            numberOfLines: 1,
          }}
        >
          {p.name ?? p.view.roomName}
        </Text>
      </View>
      <If when={p.view.number !== undefined}>
        <Text
          testID="bot-goal-count"
          style={{ ...secondary(), flexShrink: 0 }}
        >{`${p.view.number}/${p.view.count}`}</Text>
      </If>
    </View>
  );
}

type Props = { chat: ChatProps; view: GoalView; open: Signal<boolean> };
function GoalBar(p: Props) {
  const dot = () =>
    p.view.status === "stopped"
      ? alpha(colors.text, 0.36)
      : p.view.status === "paused" || p.view.idle
        ? star
        : p.view.status === "drafting"
          ? accent
          : green;
  return (
    <Button
      testID="bot-goal-toggle"
      accessibilityLabel={p.view.barLabel}
      accessibilityState={{ expanded: p.open() }}
      onPress={() => p.open.update((value) => !value)}
      {...feedback()}
      style={{ ...row, height: 30, gap: 8, paddingHorizontal: 14, minWidth: 0 }}
    >
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 12,
          right: 12,
          height: 0.5,
          backgroundColor: alpha(colors.text, 0.08),
        }}
      />
      <If
        when={p.view.status === "complete"}
        else={
          <View
            style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 4, backgroundColor: dot() }}
          />
        }
      >
        <Icon name="check" tint={green} size={14} />
      </If>
      <Text
        testID="bot-goal-status"
        style={{ ...secondary(), numberOfLines: 1, flexShrink: 1, minWidth: 0 }}
      >
        {p.view.barLabel}
      </Text>
      <If when={!p.open() && p.view.segments.length > 0}>
        <View style={{ ...row, gap: 3, flexShrink: 1, minWidth: 0 }}>
          <Each of={p.view.segments} key="index">
            {(segment, index) => (
              <Progress
                testID={`bot-goal-segment-${index() + 1}`}
                accessibilityLabel={p.view.stages[index()]?.title}
                value={segment() === "done" ? 100 : 0}
                indeterminate={segment() !== "done" && segment() !== "todo"}
                style={{
                  width: segment() === "done" || segment() === "todo" ? 14 : 20,
                  minWidth: 3,
                  flexShrink: 1,
                }}
                trackStyle={{
                  height: 4,
                  borderRadius: 2,
                  overflow: "hidden",
                  backgroundColor: segment() === "todo" ? alpha(colors.text, 0.15) : "transparent",
                }}
                indicatorClass={segment() !== "done" && segment() !== "todo" ? "w-full" : undefined}
                indicatorStyle={{
                  height: 4,
                  borderRadius: 2,
                  backgroundColor:
                    segment() === "done"
                      ? green
                      : segment() === "paused"
                        ? star
                        : segment() === "checking"
                          ? alpha(accent, 0.6)
                          : accent,
                }}
              />
            )}
          </Each>
        </View>
      </If>
      <If when={!p.open() && p.view.faces.length > 0}>
        <View style={{ ...row, marginLeft: "auto", flexShrink: 0 }}>
          <Each of={p.view.faces.slice(0, FACES_MAX)} key={(face) => face.bot.id}>
            {(face, i) => (
              <View
                style={{
                  marginLeft: i() ? -6 : 0,
                  borderRadius: 9,
                  backgroundColor: colors.surface,
                  boxShadow: `0 0 0 2px ${colors.surface}`,
                }}
              >
                <Avatar
                  target={{ ...face().bot, kind: "bot" }}
                  main={false}
                  size={18}
                  state={face().working ? "working" : "idle"}
                />
              </View>
            )}
          </Each>
          <If when={p.view.faces.length > FACES_MAX}>
            <Text
              style={{
                fontSize: 11,
                lineHeight: 16,
                color: alpha(colors.text, 0.36),
                marginLeft: 3,
              }}
            >{`+${p.view.faces.length - FACES_MAX}`}</Text>
          </If>
        </View>
      </If>
      <View style={{ marginLeft: p.open() ? "auto" : 0, flexShrink: 0 }}>
        <Icon
          name={p.open() ? "chevron-up" : "chevron-down"}
          tint={alpha(colors.text, 0.36)}
          size={14}
        />
      </View>
    </Button>
  );
}

export function GoalPod(p: Props) {
  return (
    <Collapsible
      open={p.open()}
      reveal
      content={<GoalPanel chat={p.chat} view={p.view} open={p.open()} />}
    >
      <GoalBar chat={p.chat} view={p.view} open={p.open} />
    </Collapsible>
  );
}
