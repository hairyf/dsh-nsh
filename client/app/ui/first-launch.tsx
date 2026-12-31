import {
  Canvas,
  cleanup,
  computed,
  effect,
  Image,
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

export function FirstLaunch() {
  const state = signal<"checking" | "playing" | "done">("checking");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const finish = () => {
    if (!disposed) state.set("done");
  };
  void Storage.getItem(seenKey).then((seen) => {
    if (disposed) return;
    if (seen) return finish();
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
      <Reveal finish={finish} />
    </If>
  );
}

function Reveal(p: { finish: () => void }) {
  // The title reserves the exact landing space. Only the moving mark is visible until handoff.
  showingLaunchMark.set(true);
  const seconds = signal(0);
  const size = () => Math.min(164, windowSize().width * 0.32, windowSize().height * 0.29);
  const count = windowSize().width < 600 ? 1200 : 2100;
  const field = computed(() => createParticleField(count, isDark()));
  const travelStart = 3.2;
  const travelDuration = 0.96;
  const travel = () => smooth((seconds() - travelStart) / travelDuration);
  // On phones the destination is nearly straight above the mark. Curve around the second title line.
  const position = computed(() => {
    const { width, height } = windowSize();
    const target = destination();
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
  function tick(now: number) {
    start ??= now;
    const elapsed = (now - start) / 1000;
    if (elapsed >= travelStart + travelDuration || (elapsed >= travelStart && !destination()))
      return p.finish();
    seconds.set(elapsed);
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
          opacity: smooth((seconds() - 2.68) / 0.42),
          ...position(),
        }}
      />
    </View>
  );
}
