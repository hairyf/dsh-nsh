/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/activity-chart.tsx */
import { Canvas, View } from "nsh";
import type { GetApiSupermeshTriggerStatsResponse } from "../../../apis/index.type";
import { alpha, smColor } from "../../../components/primitives";

function buildCurvePoints(values: number[], width: number, height: number): { x: number; y: number }[] {
  if (values.length < 2) return [];
  const padTop = 10;
  const padBottom = 0;
  const usableH = Math.max(12, height - padTop - padBottom);
  const maxVal = Math.max(...values, 1);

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

export function ActivityChart(props: { textWidth: number; buckets: GetApiSupermeshTriggerStatsResponse["buckets"] }) {
  return (
    <View
      testID="sm-curve"
      style={{
        position: "absolute",
        left: Math.max(0, props.textWidth + 20 + 8),
        right: 0,
        bottom: 0,
        height: 168,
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

          const fillGrad = c.createLinearGradient(0, 0, 0, height);
          fillGrad.addColorStop(0, alpha(blue, 0.22));
          fillGrad.addColorStop(1, alpha(blue, 0.02));

          c.beginPath();
          traceSmoothLine(c, pts);
          c.lineTo(pts[pts.length - 1].x, height);
          c.lineTo(pts[0].x, height);
          c.closePath();
          c.fillStyle = fillGrad;
          c.fill();

          c.beginPath();
          traceSmoothLine(c, pts);
          c.strokeStyle = blue;
          c.lineWidth = 1.8;
          c.lineCap = "round";
          c.lineJoin = "round";
          c.stroke();
        }}
      />
    </View>
  );
}
