/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/activity-chart.tsx */
import { Canvas, View } from "nsh";
import type { GetApiSupermeshTriggerStatsResponse } from "../../../apis/index.type";
import { alpha, smColor } from "../../../components/primitives";

function buildCurvePoints(values: number[], width: number, height: number): { x: number; y: number }[] {
  const padTop = 14;
  const padBottom = 6;
  const usableH = Math.max(12, height - padTop - padBottom);
  const maxVal = Math.max(...values, 1);

  if (values.length === 0) {
    return [
      { x: 0, y: height - padBottom },
      { x: width, y: height - padBottom },
    ];
  }
  if (values.length === 1) {
    const y = padTop + usableH * (1 - values[0] / maxVal);
    return [
      { x: 0, y },
      { x: width, y },
    ];
  }

  return values.map((val, idx) => ({
    x: (idx / (values.length - 1)) * width,
    y: padTop + usableH * (1 - Math.max(0, val) / maxVal),
  }));
}

function traceSmoothLine(c: any, pts: { x: number; y: number }[]): void {
  if (pts.length === 0) return;
  c.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 2) {
    c.lineTo(pts[1].x, pts[1].y);
    return;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    c.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }
}

export function ActivityChart(props: { buckets: GetApiSupermeshTriggerStatsResponse["buckets"] }) {
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 152,
        opacity: 0.65,
        maskImage: "linear-gradient(to right, transparent 5%, black 70%)",
        pointerEvents: "none",
      }}
    >
      <Canvas
        style={{ width: "100%", height: "100%" }}
        draw={(c, { width, height }) => {
          c.clearRect(0, 0, width, height);
          if (width <= 0 || height <= 0) return;

          const counts = props.buckets.map(bucket => bucket.count);
          const pts = buildCurvePoints(counts, width, height);
          if (pts.length < 2) return;

          const blue = smColor("blue");

          // Horizontal fade: keep left 0..28% fully transparent so Total/Filtered labels never collide.
          const fillGrad = c.createLinearGradient(0, 0, width, 0);
          fillGrad.addColorStop(0, alpha(blue, 0));
          fillGrad.addColorStop(0.28, alpha(blue, 0));
          fillGrad.addColorStop(0.58, alpha(blue, 0.14));
          fillGrad.addColorStop(1, alpha(blue, 0.24));

          c.beginPath();
          traceSmoothLine(c, pts);
          c.lineTo(pts[pts.length - 1].x, height);
          c.lineTo(pts[0].x, height);
          c.closePath();
          c.fillStyle = fillGrad;
          c.fill();

          const strokeGrad = c.createLinearGradient(0, 0, width, 0);
          strokeGrad.addColorStop(0, alpha(blue, 0));
          strokeGrad.addColorStop(0.28, alpha(blue, 0));
          strokeGrad.addColorStop(0.52, alpha(blue, 0.78));
          strokeGrad.addColorStop(1, alpha(blue, 0.95));

          c.beginPath();
          traceSmoothLine(c, pts);
          c.strokeStyle = strokeGrad;
          c.lineWidth = 1.8;
          c.lineCap = "round";
          c.lineJoin = "round";
          c.stroke();
        }}
      />
    </View>
  );
}
