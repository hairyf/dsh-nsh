// Adapted for NSH from zai-org/ZCode 82a618d, ai-elements/chat-loading.tsx (Apache-2.0).
import {
  Animated,
  Canvas,
  computed,
  createAnimatedValue,
  effect,
  lifecycle,
  reduceMotion,
  signal,
  Text,
  View,
} from "nsh";
import { alpha, colors } from "../../../components/gallery-ui";
import { workDuration } from "./work-policy";

// Original dotted D: a straight stem and a single rounded bowl.
const ORB_D_POINTS = [
  [2, 2],
  [4, 2],
  [6, 2],
  [8, 2],
  [10, 2],
  [2, 4],
  [4, 4],
  [10, 4],
  [12, 4],
  [2, 6],
  [4, 6],
  [12, 6],
  [14, 6],
  [2, 8],
  [4, 8],
  [12, 8],
  [14, 8],
  [2, 10],
  [4, 10],
  [12, 10],
  [14, 10],
  [2, 12],
  [4, 12],
  [10, 12],
  [12, 12],
  [2, 14],
  [4, 14],
  [6, 14],
  [8, 14],
  [10, 14],
] as const;
const ORB_POINT_COUNT = 105;
const ORB_D_TARGETS = new Map(
  ORB_D_POINTS.map((point, index) => [
    Math.floor((index * ORB_POINT_COUNT) / ORB_D_POINTS.length),
    point,
  ]),
);
const ORB_SPHERE = Array.from({ length: ORB_POINT_COUNT }, (_, index) => {
  const y = 1 - (index / (ORB_POINT_COUNT - 1)) * 2;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = Math.PI * (3 - Math.sqrt(5)) * index;
  return [Math.cos(theta) * radius, y, Math.sin(theta) * radius] as const;
});
const easeOrbMorph = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function LoadingOrb() {
  const time = signal(0);
  effect(() => {
    if (reduceMotion() || lifecycle() === "background") return;
    const start = performance.now();
    let frame = requestAnimationFrame(draw);
    function draw(now: number) {
      time.set(now - start);
      frame = requestAnimationFrame(draw);
    }
    return () => cancelAnimationFrame(frame);
  });
  return (
    <Canvas
      style={{ width: 16, height: 16, flexShrink: 0, pointerEvents: "none" }}
      draw={(cx) => {
        const now = time();
        const elapsed = reduceMotion() ? 6300 : now % 8240;
        const morph =
          elapsed < 5000
            ? 0
            : elapsed < 6296
              ? easeOrbMorph((elapsed - 5000) / 1296)
              : elapsed < 7160
                ? 1
                : elapsed < 7952
                  ? 1 - easeOrbMorph((elapsed - 7160) / 792)
                  : 0;
        const angle = (now / 2500) * Math.PI * 2;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        ORB_SPHERE.forEach((sphere, index) => {
          const target = ORB_D_TARGETS.get(index);
          if (!target && index % 3 !== 0) return;
          const [sx, sy, sz] = sphere;
          const orbX = 8 + 6.4 * (sx * cos + sz * sin);
          const orbY = 8 - 6.4 * sy;
          const depth = (-sx * sin + sz * cos + 1) / 2;
          const orbOpacity = index % 3 === 0 ? 0.35 + 0.6 * depth : 0;
          const stagger =
            morph === 0 || morph === 1
              ? morph
              : Math.max(0, Math.min(1, morph + (index / ORB_POINT_COUNT - 0.5) * 0.06));
          const [targetX, targetY] = target ?? [orbX, orbY];
          const dx = targetX - orbX;
          const dy = targetY - orbY;
          const length = Math.hypot(dx, dy) || 1;
          const arc = Math.sin(Math.PI * stagger) * 0.45 * (index % 2 ? 1 : -1);
          const letterOpacity = target
            ? 0.165 + 0.025 * Math.sin(index + (reduceMotion() ? 0 : angle))
            : 0;
          const opacity = orbOpacity + (letterOpacity - orbOpacity) * stagger;
          if (opacity <= 0) return;
          cx.fillStyle = alpha(colors.text, opacity);
          const x = orbX + dx * stagger - (dy / length) * arc;
          const y = orbY + dy * stagger + (dx / length) * arc;
          const radius = 0.625 + 0.375 * stagger;
          if (stagger > 0.5) cx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
          else {
            cx.beginPath();
            cx.arc(x, y, radius, 0, Math.PI * 2);
            cx.fill();
          }
        });
      }}
    />
  );
}

export function WorkingText(p: { text: string }) {
  const phase = createAnimatedValue(-1);
  const width = signal(0);
  const font = { fontSize: 14, lineHeight: 21, numberOfLines: 1 } as const;
  effect(() => {
    if (reduceMotion() || lifecycle() === "background") return;
    const loop = Animated.keyframes(phase, {
      keyframes: [-1, 1],
      duration: 4000,
      iterations: "infinite",
    });
    void loop.start();
    return () => loop.reset();
  });
  return (
    <View
      onLayout={(e) => width.set(e.bounds.size.width)}
      style={{ minWidth: 0, flexShrink: 1, overflow: "hidden" }}
    >
      <Text style={{ ...font, color: colors.muted }}>{p.text}</Text>
      <If when={!reduceMotion() && width() > 0}>
        <View
          accessibilityElementsHidden
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            pointerEvents: "none",
            maskImage: "linear-gradient(to right, transparent 0%, black 50%, transparent 100%)",
            translate: [phase.mul(width()), 0],
          }}
        >
          <Text style={{ ...font, color: colors.text, translate: [phase.mul(-width()), 0] }}>
            {p.text}
          </Text>
        </View>
      </If>
    </View>
  );
}

export function ChatLoading(p: { zh: boolean; since?: number }) {
  const now = signal(Date.now());
  // Reconcile snapshots without restarting (and starving) the one-second ticker.
  const baseline = computed<number>((previous) => {
    const current = Date.now();
    return Math.min(previous ?? current, p.since && p.since > 0 ? p.since : current);
  });
  effect(() => {
    if (lifecycle() === "background") return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  return (
    <View
      testID="chat-loading"
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", alignItems: "center", minHeight: 20, gap: 8 }}
    >
      <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
        <LoadingOrb />
      </View>
      <WorkingText text={p.zh ? "工作中" : "Working"} />
      <Text
        testID="chat-loading-elapsed"
        style={{ fontSize: 13, color: colors.faint, fontFamily: "monospace", numberOfLines: 1 }}
      >
        {workDuration(now() - baseline(), p.zh)}
      </Text>
    </View>
  );
}
