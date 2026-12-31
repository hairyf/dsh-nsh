import {
  Canvas,
  cleanup,
  computed,
  effect,
  Image,
  keymap,
  platform,
  reduceMotion,
  signal,
  Storage,
  View,
  type ViewRef,
  windowSize,
} from "nsh";
import { colors, isDark } from "../../components/gallery-ui/index";
import { appIconUri } from "./app-icon";
import { createParticleField, smooth } from "./launch-particles";

const seenKey = "app.firstLaunch.seen";
const cover = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;
type Destination = { anchor: ViewRef; x: number; y: number; size: number };
const destination = signal<Destination | null>(null);
const showingLaunchMark = signal(false);

// Both onboarding layouts supply the actual destination, including scroll and safe-area offsets.
export function WelcomeLogo(p: { testID: string; size: number }) {
  let anchor: ViewRef | undefined;
  let revision = 0;
  async function place() {
    const request = ++revision;
    const box = await anchor?.measure();
    if (request !== revision || !anchor || !box?.bounds.size.width) return;
    const { width, height } = box.bounds.size;
    destination.set({
      anchor,
      x: box.pagePosition.x + width / 2,
      y: box.pagePosition.y + height / 2,
      size: width,
    });
  }
  // A parent can move the logo without changing its bounds within the title row.
  effect(() => {
    windowSize();
    if (showingLaunchMark()) void place();
  });
  cleanup(() => {
    revision++;
    if (destination()?.anchor === anchor) destination.set(null);
  });
  return (
    <View
      ref={(node) => {
        anchor = node;
      }}
      onLayout={place}
      testID={p.testID}
      style={{ width: p.size, height: p.size, flexShrink: 0, opacity: showingLaunchMark() ? 0 : 1 }}
    >
      <Image src={appIconUri} accessible={false} style={{ ...cover, objectFit: "contain" }} />
    </View>
  );
}

export function FirstLaunch(props: { pending?: () => boolean; installing?: () => boolean }) {
  const state = signal<"checking" | "playing" | "done">("checking");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const finish = () => {
    if (!disposed) state.set("done");
  };
  effect(() => {
    if (props.installing?.()) finish();
  });
  if (platform.desktop) {
    const replay = () => {
      if (state() === "done" && !reduceMotion()) state.set("playing");
    };
    cleanup(keymap.bind("mod+shift+l", replay, { when: "always" }));
  }
  void Storage.getItem(seenKey).then((seen) => {
    if (disposed) return;
    if (seen || props.installing?.()) return finish();
    void Storage.setItem(seenKey, "1").catch(() => {});
    if (reduceMotion()) finish();
    else state.set("playing");
  }, finish);
  return (
    <If
      when={state() === "playing" && !reduceMotion()}
      else={
        <If when={state() === "checking"}>
          <View style={{ ...cover, backgroundColor: colors.background }} />
        </If>
      }
    >
      <Reveal finish={finish} pending={props.pending} />
    </If>
  );
}

function Reveal(p: { finish: () => void; pending?: () => boolean }) {
  // The title reserves the exact landing space. Only the moving mark is visible until handoff.
  showingLaunchMark.set(true);
  const seconds = signal(0);
  const size = () => Math.min(164, windowSize().width * 0.32, windowSize().height * 0.29);
  const count = windowSize().width < 600 ? 1200 : 2100;
  const field = computed(() => createParticleField(count, isDark()));
  const travelStart = 3.2;
  const travelDuration = 0.96;
  const landing = signal(false);
  const travel = () => smooth((seconds() - travelStart) / travelDuration);
  // On phones the destination is nearly straight above the mark. Curve around the second title line.
  const position = computed(() => {
    const { width, height } = windowSize();
    const target = landing() ? destination() : null;
    const t = travel();
    const dx = target ? target.x - width / 2 : 0;
    const dy = target ? target.y - height / 2 : 0;
    const arc = Math.sin(Math.PI * t);
    const sideArc = Math.min(size() * 0.68, Math.max(0, -dy - Math.abs(dx)) * 0.45);
    return {
      left: (width - size()) / 2 + dx * t + sideArc * arc,
      top: (height - size()) / 2 + dy * t - 32 * arc,
      scale: target ? 1 + (target.size / size() - 1) * t : 1,
    };
  });
  let start: number | undefined;
  let readySince: number | undefined;
  let departure: number | undefined;
  function tick(now: number) {
    start ??= now;
    const elapsed = (now - start) / 1000;
    // Keep the mark centered while startup decides whether to show model setup.
    // Bound the wait so a stalled runtime can still show recovery controls.
    if (elapsed >= travelStart && departure === undefined) {
      if (p.pending?.()) readySince = undefined;
      else readySince ??= elapsed;
      const settled = readySince !== undefined && elapsed - readySince >= 0.15;
      if (destination() || settled || elapsed >= travelStart + 3) {
        landing.set(!!destination());
        departure = elapsed;
      }
    }
    const progress = departure === undefined ? 0 : elapsed - departure;
    if (progress >= travelDuration) return p.finish();
    seconds.set(Math.min(elapsed, travelStart) + progress);
    frame = requestAnimationFrame(tick);
  }
  let frame = requestAnimationFrame(tick);
  cleanup(() => {
    cancelAnimationFrame(frame);
    showingLaunchMark.set(false);
  });

  return (
    <View
      testID="first-launch"
      onPress={p.finish}
      accessible={false}
      style={{ ...cover, overflow: "hidden", justifyContent: "center", alignItems: "center" }}
    >
      <View style={{ ...cover, backgroundColor: colors.background, opacity: 1 - travel() }} />
      <Canvas
        style={cover}
        draw={(ctx, { width, height }) => {
          ctx.fillStyle = colors.text;
          field()(ctx, width, height, size(), seconds());
        }}
      />
      <Image
        testID="launch-mark"
        src={appIconUri}
        accessible={false}
        style={{
          position: "absolute",
          width: size(),
          height: size(),
          objectFit: "contain",
          opacity: smooth((seconds() - 2.68) / 0.42) * (landing() ? 1 : 1 - travel()),
          ...position(),
        }}
      />
    </View>
  );
}
