// DS-Bot a6b1ddc src/client/{header,styles,motion,goal,worker-island}.js, Apache-2.0.
// Copyright 2026 Fei2411 and the DS Bot contributors.
import {
  computed,
  effect,
  Image,
  inputModality,
  linkedSignal,
  Overlay,
  platform,
  reduceMotion,
  signal,
  Text,
  View,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import { Button } from "nsh/base";
import { isDark } from "../../../../../client/components/gallery-ui";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { agentAvatar } from "../../shared/creation";
import { Avatar } from "../avatar/avatar";
import type { ChatProps } from "../contracts";
import { goalFor, GoalPod, GoalTitle } from "../goals/goal";
import { LiveVoice } from "../live";
import { liveDraft } from "../live/draft";
import { WorkerStatus } from "../details/workers";

// motion.js springEasing(400, 31.2): the 25 stops of SPRING_SHAPE's CSS linear().
// NSH transitions animate paint, not width or margin. Drive both layout properties
// and the associated translation from the same clock; keep paint transitions native.
const shape = [
  0, 0.051, 0.1692, 0.3153, 0.4639, 0.6001, 0.7163, 0.8102, 0.8823, 0.935, 0.9717, 0.9955, 1.0098,
  1.0171, 1.0198, 1.0195, 1.0175, 1.0147, 1.0117, 1.0089, 1.0064, 1.0044, 1.0028, 1.0016, 1,
];
function shapeProgress(shown: () => boolean) {
  let current = Number(shown());
  const progress = linkedSignal(() => (reduceMotion() ? Number(shown()) : current));
  effect(() => {
    const goal = Number(shown());
    const from = current;
    // CSS shortens a reversed transition according to the distance already covered.
    const duration = reduceMotion() ? 0 : 420 * Math.min(1, Math.abs(goal - from));
    if (!duration) {
      current = goal;
      return;
    }
    const start = performance.now();
    let frame: number;
    const tick = (now: number) => {
      const step = (Math.max(0, now - start) / duration) * (shape.length - 1);
      if (step >= shape.length - 1) {
        progress.set((current = goal));
        return;
      }
      const i = Math.floor(step);
      const t = shape[i] + (shape[i + 1] - shape[i]) * (step - i);
      current = from + (goal - from) * t;
      progress.set(current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  });
  return progress;
}

const ink = () => (isDark() ? "#f2f2f2" : "#141414");
const windows = platform.os === "windows";
function glass(island: boolean, hover: boolean): ViewStyle {
  const dark = isDark();
  if (island)
    return {
      backgroundColor: hover
        ? dark
          ? "rgba(160,160,160,.12)"
          : "rgba(119,119,119,.09)"
        : "transparent",
    };
  return {
    borderWidth: 0.5,
    borderColor: dark ? "rgba(255,255,255,.11)" : "rgba(20,20,20,.09)",
    backgroundColor: windows
      ? dark
        ? hover
          ? "#2a2a2a"
          : "#1f1f1f"
        : hover
          ? "#f3f3f3"
          : "#ffffff"
      : dark
        ? hover
          ? "rgba(35,35,35,.753)"
          : "rgba(20,20,20,.74)"
        : hover
          ? "rgba(237,237,237,.791)"
          : "rgba(252,252,252,.78)",
    backdropFilter: windows ? undefined : "blur(20px) saturate(180%)",
    boxShadow: dark
      ? "0 12px 32px -6px rgba(0,0,0,.42),0 2px 8px -1px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.12)"
      : "0 8px 28px -6px rgba(0,0,0,.08),0 2px 6px -1px rgba(0,0,0,.04),inset 0 1px 0 rgba(255,255,255,.82)",
  };
}
function islandStyle(radius: number): ViewStyle {
  const dark = isDark();
  // An inset rim keeps the header and goal bar at their measured heights.
  return {
    borderRadius: radius,
    overflow: "hidden",
    backgroundImage: dark
      ? "linear-gradient(168deg, rgba(31,31,31,.93) 0%, rgba(20,20,20,.86) 54%, rgba(31,31,31,.9) 100%)"
      : "linear-gradient(168deg, rgba(255,255,255,.93) 0%, rgba(252,252,252,.86) 54%, rgba(255,255,255,.9) 100%)",
    backdropFilter: windows ? undefined : "blur(40px) saturate(185%) brightness(1.02)",
    boxShadow: dark
      ? "0 26px 64px -14px rgba(0,0,0,.68),0 8px 24px -6px rgba(0,0,0,.4),0 0 0 .5px rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.14),inset 0 1px 0 rgba(255,255,255,.18),inset 0 -1px 0 rgba(0,0,0,.35)"
      : "0 22px 54px -16px rgba(15,23,42,.15),0 6px 20px -6px rgba(15,23,42,.07),0 0 0 .5px rgba(15,23,42,.08),inset 0 0 0 1px rgba(255,255,255,.92),inset 0 1px 0 #fff,inset 0 -1px 0 rgba(15,23,42,.04)",
  };
}

// GoArrow, header.js. Its 14px SVG is right-aligned inside the 18px slot.
const arrowSource = () =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="-12 -12 24 24" fill="none" stroke="${ink()}" stroke-opacity=".6" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M-7 0H7M2 -5L7 0L2 5"/></svg>`,
  );
function GoArrow(p: { shown: boolean; flipped: boolean }) {
  const reveal = shapeProgress(() => p.shown);
  return (
    <View
      testID="bot-title-tail"
      accessibilityElementsHidden
      style={{
        flexShrink: 0,
        width: Math.max(0, 18 * reveal()),
        // CSS gap 8 + margin-left -8→0. Keep the net gap explicit: NSH's
        // intrinsic measurement ignores the negative margin of a zero-width child.
        marginLeft: Math.max(0, 8 * reveal()),
        overflow: "hidden",
        alignItems: "flex-end",
        pointerEvents: "none",
        transform: [{ translateX: 6 * (reveal() - 1) }],
        opacity: p.shown ? 1 : 0,
        filter: reduceMotion() || p.shown ? "none" : "blur(6px)",
        transitionProperty: "opacity, filter",
        transitionDuration: reduceMotion() ? 0 : 180,
        transitionTimingFunction: "ease",
      }}
    >
      <Image
        src={arrowSource()}
        style={{
          width: 14,
          height: 14,
          flexShrink: 0,
          transform: [{ rotate: p.flipped ? "180deg" : "0deg" }],
          transitionProperty: "transform",
          transitionDuration: reduceMotion() ? 0 : 420,
          transitionTimingFunction: "spring(400, 31.2)",
        }}
      />
    </View>
  );
}

export function TitlePill(p: {
  chat: ChatProps;
  toggleDetails: () => void;
  search: () => void;
  available: number;
}) {
  const { t, details } = p.chat;
  const hovered = signal(false),
    focused = signal(false),
    pressed = signal(false);
  const revealed = computed(
    () => hovered() || (focused() && inputModality() === "keyboard") || !!details(),
  );
  const goal = computed(() => goalFor(p.chat));
  const editor = liveDraft(p.chat);
  const live = () => !!editor()?.opened() && !p.chat.readOnly && !p.chat.suspended?.();
  const hasPod = () => !!goal() || live();
  const room = computed(() => goal()?.roomId);
  const open = linkedSignal(() => {
    room();
    live();
    return false;
  });
  const close = () => open.set(false);
  const expanded = computed(() => hasPod() && open());
  const expansion = shapeProgress(expanded);
  const radius = () => 20 + 2 * expansion();
  const reserve = platform.desktop ? 60 : 84;
  const width = () => {
    const collapsed = Math.min(380, p.available - 120);
    const expanded = Math.min(560, p.available - Math.max(reserve, p.chat.compact ? 96 : 48));
    return Math.max(0, collapsed + expansion() * (expanded - collapsed));
  };
  const badge = computed(() =>
    p.chat.target.kind === "bot" && p.chat.target.engine
      ? agentAvatar(p.chat.target.engine.split("/")[0])?.image
      : undefined,
  );
  let island: ViewRef | undefined;
  // Only user actions mutate either disclosure, never an effect in response to the other.
  const podOpen = Object.assign(() => open(), {
    set(value: boolean) {
      if (value && details()) p.toggleDetails();
      open.set(value);
    },
    update(fn: (value: boolean) => boolean) {
      podOpen.set(fn(open()));
    },
  });
  const toggle = () => {
    close();
    p.toggleDetails();
  };
  return (
    <View
      style={{
        pointerEvents: "box-none",
        maxWidth: hasPod()
          ? "100%"
          : Math.max(0, Math.min(p.available * 0.7, p.available - (p.chat.compact ? 96 : reserve))),
        width: hasPod() ? width() : undefined,
      }}
    >
      <View
        ref={(r) => {
          island = r;
        }}
        style={{
          ...(hasPod() ? islandStyle(radius()) : {}),
          transform: [{ scale: pressed() && !hasPod() && !reduceMotion() ? 0.965 : 1 }],
          transitionProperty: "transform",
          transitionDuration: reduceMotion() ? 0 : 290,
          transitionTimingFunction: "spring(900, 48)",
        }}
      >
        <Button
          testID="bot-details"
          accessibilityLabel={t("详情", "Details")}
          expanded={details()}
          onMouseEnter={() => hovered.set(platform.desktop)}
          onMouseLeave={() => hovered.set(false)}
          onFocusIn={() => focused.set(true)}
          onFocusOut={() => focused.set(false)}
          onPressDown={() => pressed.set(true)}
          onPressUp={() => pressed.set(false)}
          onPress={toggle}
          hitSlop={platform.desktop || goal() ? 0 : 2}
          focusVisibleStyle={{
            outlineWidth: 2,
            outlineColor: "#4d6bfe",
            outlineStyle: "solid",
            outlineOffset: goal() ? -2 : 2,
          }}
          style={{
            ...glass(hasPod(), hovered()),
            height: 40,
            flexDirection: "row",
            alignItems: "center",
            cursor: "pointer",
            paddingLeft: 7.5,
            paddingRight: 13.5,
            borderRadius: radius(),
            transitionProperty: "background-color",
            transitionDuration: reduceMotion() ? 0 : 120,
            transitionTimingFunction: "ease",
          }}
        >
          <View style={{ marginRight: 8, flexShrink: 0 }}>
            <Avatar target={p.chat.target} size={24} team={p.chat.team} main={false} />
          </View>
          <If
            when={!!goal()}
            else={
              <View
                style={{ flexDirection: "row", minWidth: 0, flexShrink: 1, alignItems: "center" }}
              >
                <Text
                  style={{
                    color: ink(),
                    fontSize: 14,
                    lineHeight: 20,
                    fontWeight: "500",
                    numberOfLines: 1,
                    flexShrink: 1,
                    minWidth: 0,
                  }}
                >
                  {p.chat.target.name || t("新建聊天", "New chat")}
                </Text>
                <If when={!!badge()}>
                  <Image
                    src={badge()!}
                    style={{ flexShrink: 0, marginLeft: 4, width: 15, height: 15, borderRadius: 4 }}
                  />
                </If>
              </View>
            }
          >
            <GoalTitle view={goal()!} name={revealed() ? p.chat.target.name : undefined} />
          </If>
          <WorkerStatus chat={p.chat} revealed={revealed()} />
          <GoArrow shown={revealed()} flipped={!!details()} />
        </Button>
        <If when={live()}>
          <LiveVoice
            chat={p.chat}
            draft={editor()!}
            open={podOpen}
            close={() => {
              close();
              editor()?.opened.set(false);
            }}
          />
        </If>
        <If when={!!goal()}>
          <GoalPod chat={p.chat} view={goal()!} open={podOpen} />
        </If>
        <If when={open()}>
          <Overlay
            anchor={island}
            onPressOutside={close}
            onCancel={close}
            style={{ width: 0, height: 0 }}
          />
        </If>
      </View>
      <If when={p.chat.target.kind === "room"}>
        <View
          style={{
            position: "absolute",
            left: "100%",
            marginLeft: 2,
            top: 0,
            height: 40,
            justifyContent: "center",
          }}
        >
          <Tool
            name="search"
            label={t("搜索本群", "Search this group")}
            testID="bot-group-search"
            onPress={() => {
              close();
              p.search();
            }}
          />
        </View>
      </If>
    </View>
  );
}
