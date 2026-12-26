/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/task-chart.tsx */
import { Canvas, View } from "nsh";
import { colors } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import type { OverviewTaskSegment } from "../../../types";

export function TaskChart(props: { segments: OverviewTaskSegment[] }) {
  const { t } = useTranslation();
  const label = () => props.segments.map(segment => `${t(segment.name)} ${segment.value}`).join(" · ");

  return (
    <View
      accessibilityLabel={label()}
      style={{ width: 112, height: 112, flexShrink: 0, pointerEvents: "none" }}
    >
      <Canvas
        style={{ width: 112, height: 112 }}
        draw={(c, { width, height }) => {
          c.clearRect(0, 0, width, height);
          const cx = width / 2;
          const cy = height / 2;
          const radius = Math.min(width, height) / 2 - 12;
          const strokeWidth = 12;

          const active = props.segments.filter(seg => seg.value > 0);
          const total = active.reduce((sum, seg) => sum + seg.value, 0);

          if (total <= 0) {
            c.beginPath();
            c.arc(cx, cy, radius, 0, Math.PI * 2);
            c.strokeStyle = colors.border;
            c.lineWidth = strokeWidth;
            c.stroke();
            return;
          }

          if (active.length === 1) {
            c.beginPath();
            c.arc(cx, cy, radius, 0, Math.PI * 2);
            c.strokeStyle = active[0].color;
            c.lineWidth = strokeWidth;
            c.stroke();
            return;
          }

          const gapAngle = 0.14;
          const capPad = strokeWidth / (2 * radius);
          const fullCircle = Math.PI * 2;
          const usableAngle = Math.max(0.1, fullCircle - active.length * gapAngle);
          let cursor = -Math.PI / 2;

          for (const seg of active) {
            const sweep = (seg.value / total) * usableAngle;
            const start = cursor + Math.min(capPad, sweep * 0.25);
            const end = cursor + Math.max(sweep - Math.min(capPad, sweep * 0.25), 0.02);
            c.beginPath();
            c.arc(cx, cy, radius, start, end);
            c.strokeStyle = seg.color;
            c.lineWidth = strokeWidth;
            c.lineCap = "round";
            c.stroke();
            cursor += sweep + gapAngle;
          }
        }}
      />
    </View>
  );
}
