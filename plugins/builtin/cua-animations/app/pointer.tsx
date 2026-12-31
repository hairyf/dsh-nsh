import { Canvas, Easing, cleanup, colorScheme, computed, createAnimatedValue } from "nsh";
import cursor from "../assets/pointer.svg";
import { parsePointerCue, pointerTimeline, type PointerCue } from "../shared/pointer";

interface Size {
  width: number;
  height: number;
}

/** One native clock per sequence. A late preview joins the gesture in progress. */
function Motion(props: Size & { cue: PointerCue }) {
  const cue = props.cue;
  const { drag, contact, lift, second, slideStart, slideEnd, release, end } = pointerTimeline(cue);
  const elapsed = Math.min(end, Math.max(0, Date.now() - cue.startedAt));
  const time = createAnimatedValue(elapsed);
  if (elapsed < end) void time.timing(end, { duration: end - elapsed, easing: Easing.linear });
  cleanup(() => void time.stop());

  // A one-step interpolation holds the old value through the entire interval.
  const step = (at: number) =>
    time.interpolate({
      inputRange: [at - 1, at],
      outputRange: [0, 1],
      easing: Easing.steps(1),
    });
  const ease = (start: number, finish: number, easing: Easing = "easeOut") =>
    time.interpolate({ inputRange: [start, finish], outputRange: [0, 1], easing });
  const glide = Easing.bezier(0.2, 0, 0.2, 1);
  const approach = cue.reducedMotion || !cue.travelMs ? null : ease(0, cue.travelMs, glide);
  const slide = cue.reducedMotion ? step(slideStart) : ease(slideStart, slideEnd, glide);
  const trace = step(slideStart).sub(step(slideEnd));

  function pressedScale() {
    if (!cue.clicks || cue.reducedMotion) return 1;
    let down = ease(cue.travelMs, contact);
    if (cue.clicks > 1) {
      down = down.sub(ease(lift, lift + 60)).add(ease(lift + 60, second));
    }
    const up = cue.clicks > 1 ? second + cue.holdMs : release;
    return down
      .sub(ease(up, up + 170))
      .mul(-0.14)
      .add(1);
  }
  const scale = pressedScale();
  const ripples = [contact, second].slice(0, cue.clicks).map((at) => {
    if (cue.reducedMotion) return { scale: 1, opacity: step(200).mul(-1).add(1) };
    const progress = ease(at, at + 680);
    return { scale: progress.mul(0.85).add(0.15), opacity: step(at).sub(progress).mul(0.8) };
  });

  return (
    <Canvas
      testID="cua-pointer"
      accessibilityElementsHidden
      style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}
      draw={(ctx, size) => {
        // Only the target coordinates stretch with the preview. Strokes and the tip stay in points.
        const { x, y, fromX, fromY, toX, toY } = props.cue;
        const sx = size.width / props.width;
        const sy = size.height / props.height;
        ctx.strokeStyle = "#3b82f6";
        if (drag) {
          ctx.globalAlpha = trace;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(x * sx, y * sy);
          ctx.lineTo(toX * sx, toY * sy);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (approach) {
          ctx.translate(
            approach.mul((x - fromX) * sx).add(fromX * sx),
            approach.mul((y - fromY) * sy).add(fromY * sy),
          );
        } else ctx.translate(x * sx, y * sy);
        for (const ripple of ripples) {
          ctx.save();
          ctx.scale(ripple.scale, ripple.scale);
          ctx.globalAlpha = ripple.opacity;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, 20, 0, 2 * Math.PI);
          ctx.stroke();
          ctx.restore();
        }
        if (drag) ctx.translate(slide.mul((toX - x) * sx), slide.mul((toY - y) * sy));
        ctx.globalAlpha = 1;
        ctx.scale(scale, scale);
        ctx.shadowColor = colorScheme() === "dark" ? "#ffffff1f" : "#0000001a";
        ctx.shadowOffsetY = 1;
        ctx.shadowBlur = 2;
        ctx.drawImage(cursor, -2, -2, 21, 21);
      }}
    />
  );
}

export function Pointer(props: Size & { data: unknown }) {
  const actions = computed(() => {
    const cue = parsePointerCue(props.data);
    if (!cue || !Number.isFinite(props.width) || !Number.isFinite(props.height)) return [];
    return props.width > 0 && props.height > 0 ? [cue] : [];
  });
  return (
    <Each of={actions()} key={(cue) => cue.sequence}>
      {(cue) => <Motion cue={cue()} width={props.width} height={props.height} />}
    </Each>
  );
}
