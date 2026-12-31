// Adapted from DS-Bot e818174f1, Apache-2.0. NSH controls replace the DOM.
import { Canvas, computed, effect, Image, linkedSignal, signal, Text, untracked, View, type MouseEvent, type ViewRef } from "nsh";
import { LiveMark, type Picture as MotionPicture } from "../avatar-motion/clock";
import { clock, noteInput, observeMark } from "../avatar-motion/host";
import { box, paintMark } from "../avatar-motion/paint";
import { FLAT_ORIGIN, MARGIN } from "../avatar-motion/stage.js";
export { noteAvatarScroll } from "../avatar-motion/host";
import { Avatar as Picture } from "nsh/base";
import { alpha, isDark } from "../../../../../client/components/gallery-ui";
import type { Member, Target, Team } from "../../shared/api";
import { fish, star, symbols } from "./avatar-assets";
import {
  fnv1a,
  lookOf,
  shapeOf,
  characterStandaloneSvg,
  MAIN_LOOK,
} from "../../notice/shared/characters.js";
import { avatarBadge } from "../../notice/shared/mark-states.js";
export { lookOf };
const uri = (svg: string) => "data:image/svg+xml," + encodeURIComponent(svg);
const starSource = uri(star);
const ink = () => (isDark() ? "#f2f2f2" : "#141414");
function mark(bot?: Member, holes = "") {
  const { shape, color } = lookOf(bot);
  const svg = characterStandaloneSvg(shape, color, { dark: isDark(), size: 100 });
  return uri(holes ? svg.replace("</mask>", holes + "</mask>") : svg);
}
export function DsBotIcon(p: { size: number }) {
  return (
    <Image
      testID="bot-mode-mark"
      src={uri(characterStandaloneSvg(MAIN_LOOK.shape, MAIN_LOOK.color, { dark: isDark(), size: 100 }))}
      style={{ width: p.size, height: p.size, objectFit: "contain" }}
    />
  );
}
export function SidebarIcon(p: { name: keyof typeof symbols; size: number; tint?: string }) {
  return (
    <Image
      src={uri(symbols[p.name].replaceAll("COLOR", ink()))}
      style={{ width: p.size, height: p.size, tintColor: p.tint, opacity: p.tint ? 1 : p.name === "pin" ? 0.36 : 0.6 }}
    />
  );
}

// client/mark.js
// A group avatar seats its members' characters in the frame: two on a
// diagonal, three in a triangle, four in a grid, and past four three plus a "+N" seat.
function clusterSeats(count: number, frame: number) {
  if (count === 1) return [[0, 0, frame]];
  if (count === 2)
    return [
      [0, 0, (frame * 2) / 3],
      [frame / 3, frame / 3, (frame * 2) / 3],
    ];
  if (count === 3) {
    const size = (frame * 5) / 9;
    const rest = frame - size;
    return [
      [rest / 2, 0, size],
      [0, rest, size],
      [rest, rest, size],
    ];
  }
  const half = frame / 2;
  return [
    [0, 0, half],
    [half, 0, half],
    [0, half, half],
    [half, half, half],
  ];
}

function seats(room: Target, team: Team | undefined, size: number) {
  const roster = new Map(team?.bots.map((bot) => [bot.id, bot]));
  const members = (room.members ?? [])
    .map((id) => roster.get(id))
    .filter((item): item is Member => !!item);
  // A group with one Bot left shows the user beside it.
  const people = members.length === 1 ? [members[0], null] : members;
  if (!people.length) return [];
  const inline = size <= 20 && people.length > 1;
  const seats = clusterSeats(Math.min(people.length, 4), size);
  const overflow = people.length > 4 ? people.length - 3 : 0;
  // A later seat cuts a gap of frame/14 into each seat it overlaps.
  const gap = size / 14;
  const rings = seats.map(([x, y, s]) => ({ cx: x + s / 2, cy: y + s / 2, r: s * 0.48 + gap }));
  const layout = inline ? people.slice(0, 4).map((_, i) => [i * size * 0.7, 0, size]) : seats;
  return layout.map(([x, y, s], index) => {
    const holes = rings
      .slice(index + 1)
      .filter((ring) => Math.hypot(ring.cx - x - s / 2, ring.cy - y - s / 2) < ring.r + s * 0.46)
      .map(
        (ring) =>
          `<circle cx="${((ring.cx - x) * 100) / s}" cy="${((ring.cy - y) * 100) / s}" r="${(ring.r * 100) / s}" fill="black"/>`,
      )
      .join("");
    return {
      left: x,
      top: y,
      size: s,
      holes: inline ? "" : holes,
      bot: people[index] ?? undefined,
      more: index === 3 ? (inline ? people.length - 3 : overflow) : 0,
    };
  });
}
type Props = { target: Target; size: number; team?: Team; main?: boolean; badge?: boolean; state?: string; live?: boolean; hovered?: boolean; testID?: string };
function Cluster(p: Props) {
  const list = computed(() => seats(p.target, p.team, p.size));
  return (
    <View style={{ width: p.size, height: p.size }}>
      <If when={!list().length}>
        <Image src={mark()} style={{ width: p.size, height: p.size }} />
      </If>
      <Each of={list()}>
        {(seat) => (
          <Picture
            accessibilityLabel=""
            src={seat().more ? undefined : seat().bot?.avatar?.image}
            imageClass="rounded-full overflow-hidden"
            style={{
              position: "absolute",
              left: seat().left,
              top: seat().top,
              width: seat().size,
              height: seat().size,
            }}
            fallbackStyle={{
              alignItems: "center",
              justifyContent: "center",
              borderRadius: seat().size / 2,
              backgroundColor: seat().more || !seat().bot ? alpha(ink(), 0.12) : "transparent",
            }}
            fallback={
              seat().more ? (
                <Text
                  style={{ color: ink(), fontSize: Math.max(8, Math.round(seat().size * 0.36)) }}
                >
                  +{seat().more}
                </Text>
              ) : seat().bot ? (
                <Image
                  src={mark(seat().bot, seat().holes)}
                  style={{ width: seat().size, height: seat().size }}
                />
              ) : null
            }
          />
        )}
      </Each>
    </View>
  );
}
export function Avatar(p: Props) {
  const main = () =>
    p.target.kind === "bot" &&
    (p.main ??
      (p.target.main ||
        p.team?.mainBotId === p.target.id ||
        p.team?.mainBotIds?.includes(p.target.id)));
  const view = signal<ViewRef>();
  const look = computed(() => lookOf(p.target));
  const shape = computed<string>(() => look().shape);
  const id = computed(() => p.target.id);
  const enabled = computed(() => p.target.kind === "bot" && (p.live ?? (p.size >= 48 || !!main())));
  const failedImage = signal<string>();
  const photo = computed(() => !!look().image && failedImage() !== look().image);
  // Reset the displayed frame when its owner changes, never by writing from an effect.
  const owner = computed(() => {
    const host = view();
    return host && enabled() ? { host, turns: !photo(), name: shape(), seed: fnv1a(String(id())) } : null;
  });
  const motion = linkedSignal<MotionPicture | null>(() => {
    owner();
    return null;
  });
  const over = signal(false);
  let side = 1;
  let previous: { name: string; seed: number; turns: boolean } | undefined;
  let current: LiveMark | undefined;
  let measure: (() => void) | undefined;
  const aim = ({ position }: MouseEvent) => {
    if (!current) return;
    noteInput();
    const x = 2 * position.x / p.size - 1;
    side = x < 0 ? -1 : 1;
    current.act(engine => engine.gaze({x, y: 2 * position.y / p.size - 1}));
    over.set(true);
  };
  effect(() => {
    const source = owner();
    if (!source) return;
    const { host, turns, name, seed } = source;
    const mark = untracked(() => new LiveMark(clock, {
      look: {shape: name, color: look().color}, def: shapeOf(name), size: p.size,
      live: true, turns, visible: false, seed, paint: motion.set,
    }));
    // Selecting another built-in in the existing preview answers immediately,
    // without waiting for an ambient glance. Keep the model per shape, not per Bot.
    if (turns && previous?.seed === seed && (!previous.turns || previous.name !== name)) {
      mark.act(engine => engine.poke());
    }
    previous = { name, seed, turns };
    current = mark;
    measure = observeMark(mark,host);
    effect(() => mark.update({size: p.size}));
    let petting = false;
    effect(() => {
      const hover = over() || !!p.hovered;
      if (hover === petting) return;
      petting = hover;
      if (hover) {
        noteInput();
        // A pointer hit proves visibility even before an async layout read.
        mark.setVisible(true);
      }
      mark.act(engine => engine.pet(hover, side));
    });
    effect(() => mark.setActivity(p.state ?? "idle"));
    return () => { current = undefined; measure = undefined; };
  });
  const pose = computed(() => motion()?.pose);
  const drawing = computed(() => !!motion()?.shapes);
  const badge = () => Math.max(14, Math.min(22, p.size * 0.36));
  const agent = () => p.target.kind === "agent";
  const badgeKind = () =>
    avatarBadge(p.state ?? "idle", { main: !!main(), badge: p.target.kind === "bot" && p.badge !== false });
  return (
    <Picture
      testID={p.testID}
      ref={view.set}
      onLayout={() => measure?.()}
      onMouseEnter={aim}
      onMouseMove={aim}
      onMouseLeave={() => { over.set(false); current?.act(engine => engine.gaze(null)); }}
      onMouseUp={(e) => { if (e.button === "left") current?.act(engine => engine.poke()); }}
      onStatusChange={({status}) => { if (status === "error") failedImage.set(look().image); else if (status === "loaded") failedImage.set(undefined); }}
      imageStyle={pose() ? {
        transformOrigin: FLAT_ORIGIN,
        transform: [{translateX: pose()!.x * p.size / 100}, {translateY: pose()!.y * p.size / 100}, {rotate: `${pose()!.roll}deg`}, {scaleX: pose()!.sx}, {scaleY: pose()!.sy}],
      } : undefined}
      accessibilityLabel={p.target.name}
      src={p.target.avatar?.image}
      imageClass="rounded-full overflow-hidden"
      style={{ width: p.size, height: p.size, flexShrink: 0 }}
      fallbackStyle={{
        alignItems: "center",
        justifyContent: "center",
        borderRadius: p.size / 2,
        backgroundColor: agent() ? alpha(ink(), 0.08) : "transparent",
      }}
      fallback={
        p.target.kind === "room" ? (
          <Cluster target={p.target} team={p.team} size={p.size} />
        ) : (
          <Image
            src={agent() ? uri(fish.replaceAll("COLOR", ink())) : mark(p.target)}
            style={{
              opacity: drawing() ? 0 : 1,
              width: agent() ? p.size * 0.66 : p.size,
              height: agent() ? p.size * 0.49 : p.size,
            }}
          />
        )
      }
    >
      <If when={drawing()}>
        <Canvas
          style={{ position: "absolute", pointerEvents: "none", left: -MARGIN*p.size, top: -MARGIN*p.size, width: box*p.size, height: box*p.size }}
          draw={(ctx, size) => {
            const shapes = motion()?.shapes;
            if (shapes) paintMark(ctx, size.width, shapes, look().color, isDark());
          }}
        />
      </If>
      <If when={badgeKind() === "alert" || badgeKind() === "working"}>
        <View
          style={{
            position: "absolute",
            right: badgeKind() === "alert" ? 0 : 1,
            bottom: badgeKind() === "alert" ? 0 : 1,
            width: badgeKind() === "alert" ? 12 : 8,
            height: badgeKind() === "alert" ? 12 : 8,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 6,
            backgroundColor: badgeKind() === "alert" ? "#4D6BFE" : "#10B981",
          }}
        >
          <If when={badgeKind() === "alert"}>
            <Text style={{ fontSize: 8.5, lineHeight: 12, fontWeight: "600", color: "#fff" }}>
              ?
            </Text>
          </If>
        </View>
      </If>
      <If when={badgeKind() === "main"}>
        <Image
          src={starSource}
          style={{
            position: "absolute",
            right: -p.size * 0.07,
            bottom: -p.size * 0.07,
            width: badge(),
            height: badge(),
          }}
        />
      </If>
    </Picture>
  );
}
