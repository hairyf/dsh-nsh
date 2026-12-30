import { Canvas, cleanup, Image, reduceMotion, signal, Storage, View, type ViewRef, windowSize } from "nsh";
import { colors } from "../../components/gallery-ui/index";
import { appIconUri } from "./app-icon";
import { createParticleField, smooth } from "./launch-particles";

const seenKey = "app.firstLaunch.seen";
const cover = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;
let destination: ViewRef | undefined;
const showingLaunchMark = signal(false);

// Both onboarding layouts supply the actual destination, including scroll and safe-area offsets.
export function WelcomeLogo(p: { testID: string; size: number }) {
  let anchor: ViewRef | undefined;
  cleanup(() => { if (destination === anchor) destination = undefined; });
  return (
    <View ref={node => { anchor = destination = node; }} testID={p.testID}
      style={{ width: p.size, height: p.size, flexShrink: 0, opacity: showingLaunchMark() ? 0 : 1 }}>
      <Image src={appIconUri} accessible={false} style={{ ...cover, objectFit: "contain" }} />
    </View>
  );
}

export function FirstLaunch() {
  const state = signal<"checking" | "playing" | "done">("checking");
  let disposed = false;
  cleanup(() => { disposed = true; });
  const finish = () => { if (!disposed) state.set("done"); };
  void Storage.getItem(seenKey).then(seen => {
    if (disposed) return;
    if (seen) return finish();
    void Storage.setItem(seenKey, "1").catch(() => {});
    if (reduceMotion()) finish();
    else state.set("playing");
  }, finish);
  return (
    <If when={state() === "playing" && !reduceMotion()} else={
      <If when={state() === "checking"}><View style={{ ...cover, backgroundColor: colors.background }} /></If>
    }>
      <Reveal finish={finish} />
    </If>
  );
}

function Reveal(p: { finish: () => void }) {
  // The title reserves the exact landing space. Only the moving mark is visible until handoff.
  showingLaunchMark.set(true);
  const seconds = signal(0);
  const size = () => Math.min(164, windowSize().width * 0.32, windowSize().height * 0.29);
  const drawParticles = createParticleField(windowSize().width < 600 ? 1200 : 2100);
  const travelStart = 3.2;
  const travelDuration = 0.96;
  const travel = () => smooth((seconds() - travelStart) / travelDuration);
  // On phones the destination is nearly straight above the mark. Curve around the second title line.
  const arc = () => Math.sin(Math.PI * travel());
  const sideArc = () => Math.min(size() * 0.68, Math.max(0, -goal.y - Math.abs(goal.x)) * 0.45);
  const opacity = () => smooth((seconds() - 2.68) / 0.42);
  let goal = { x: 0, y: 0, scale: 0 };
  let measured: ViewRef | undefined;
  let measuring = false;
  let nextMeasure = 0;
  let stopped = false;
  async function locate(target: ViewRef) {
    const box = await target.measure();
    if (stopped || target !== destination || !box?.bounds.size.width) return;
    const screen = windowSize();
    goal = {
      x: box.pagePosition.x + (box.bounds.size.width - screen.width) / 2,
      y: box.pagePosition.y + (box.bounds.size.height - screen.height) / 2,
      scale: box.bounds.size.width / size(),
    };
    measured = target;
  }
  let start: number | undefined;
  function tick(now: number) {
    start ??= now;
    const elapsed = (now - start) / 1000;
    if (elapsed >= travelStart + travelDuration) return p.finish();
    seconds.set(elapsed);
    // Resolve the anchor while particles are moving. Retry if the slide is still laying out.
    if (!measuring && destination && measured !== destination && elapsed >= nextMeasure && elapsed < travelStart) {
      measuring = true;
      nextMeasure = elapsed + 0.1;
      void locate(destination).catch(() => {}).finally(() => { measuring = false; });
    }
    frame = requestAnimationFrame(tick);
  }
  let frame = requestAnimationFrame(tick);
  cleanup(() => {
    stopped = true;
    cancelAnimationFrame(frame);
    showingLaunchMark.set(false);
  });

  return (
    <View testID="first-launch" onPress={p.finish} accessible={false}
      style={{ ...cover, overflow: "hidden", justifyContent: "center", alignItems: "center" }}>
      <View style={{ ...cover, backgroundColor: colors.background, opacity: 1 - travel() }} />
      <Canvas style={cover} draw={(ctx, { width, height }) => {
        ctx.fillStyle = colors.text;
        drawParticles(ctx, width, height, size(), seconds());
      }} />
      <Image testID="launch-mark" src={appIconUri} accessible={false} style={{
        width: size(), height: size(), objectFit: "contain", opacity: opacity(),
        translate: [goal.x * travel() + sideArc() * arc(), goal.y * travel() - 32 * arc()],
        scale: 1 + (goal.scale - 1) * travel(),
      }} />
    </View>
  );
}
