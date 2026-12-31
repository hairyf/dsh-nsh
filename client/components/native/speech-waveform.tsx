import { View } from "nsh";
import { colors } from "../gallery-ui";
export function SpeechWaveform(p: { levels: number[] }) {
  // Waveform.tsx: map the original 640 x 40 SVG viewBox into the measured NSH row.
  const bars = Array.from({ length: 80 }, (_, index) => index);
  const barHeight = (bar: { level: number }) => {
    const height = 1 + Math.min(1, bar.level * 5) * 17;
    return ((height * 2) / 40) * 24;
  };
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        height: 24,
        minWidth: 24,
        justifyContent: "space-around",
      }}
    >
      <Each of={bars} key={(i) => i}>
        {(i) => (
          <View
            style={{
              width: "0.46875%",
              opacity: 0.25 + i() / 120,
              height: barHeight({ level: p.levels[i()] ?? 0 }),
              borderRadius: 2,
              backgroundColor: colors.muted,
            }}
          />
        )}
      </Each>
    </View>
  );
}
