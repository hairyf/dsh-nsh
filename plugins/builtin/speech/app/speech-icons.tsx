// DeepSeek Harness ui-primitives artwork and ReadControl, copyright 2026 DeepSeek, MIT.
import { Image, View, effect, signal, reduceMotion } from "nsh";
import { colors, Spinner } from "../../../../client/components/gallery-ui";
const icons = {
  "check-outline":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke-width="1"><path vector-effect="non-scaling-stroke" d="M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4" stroke="currentColor"></path></svg>',
  "chevron-down-outline":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="1 1 14 14" fill="none" stroke-width="1"><path vector-effect="non-scaling-stroke" d="M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6" stroke="currentColor"></path></svg>',
  "chevron-up-outline":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="1 1 14 14" fill="none" stroke-width="1"><path vector-effect="non-scaling-stroke" d="M12 10L8.70711 6.70711C8.31658 6.31658 7.68342 6.31658 7.29289 6.70711L4 10" stroke="currentColor"></path></svg>',
  "speaker-outline":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke-width="1"><path vector-effect="non-scaling-stroke" d="M2 5H4.1L7.47 1.88C7.77 1.6 8.2 1.8 8.2 2.2V13.8C8.2 14.2 7.77 14.4 7.47 14.12L4.1 11H2C1.72 11 1.5 10.78 1.5 10.5V5.5C1.5 5.22 1.72 5 2 5Z" stroke="currentColor"></path><path vector-effect="non-scaling-stroke" d="M10.46 5.91C11.91 6.93 11.91 9.07 10.46 10.09" stroke="currentColor"></path><path vector-effect="non-scaling-stroke" d="M12.01 3.7C15 5.79 15 10.21 12.01 12.3" stroke="currentColor"></path></svg>',
  "stop-fill":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke-width="1"><path d="M12.5 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V12.5C2.5 13.0523 2.94772 13.5 3.5 13.5H12.5C13.0523 13.5 13.5 13.0523 13.5 12.5V3.5C13.5 2.94772 13.0523 2.5 12.5 2.5Z" fill="currentColor"></path></svg>',
  "close-outline":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke-width="1"><path vector-effect="non-scaling-stroke" d="M2.5 2.5L13.5 13.5" stroke="currentColor"></path><path vector-effect="non-scaling-stroke" d="M13.5 2.5L2.5 13.5" stroke="currentColor"></path></svg>',
  "microphone-outline":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1"><rect x="5" y="1.5" width="6" height="9" rx="3"></rect><path d="M2.35 8.675C3.075 11.3 5.2 13.125 8 13.125C10.8 13.125 12.925 11.3 13.65 8.675M8 13.125V15"></path></svg>',
};
export function SpeechIcon(p: { name: keyof typeof icons; size: number; tint: string }) {
  return (
    <Image
      src={
        "data:image/svg+xml," + encodeURIComponent(icons[p.name].replaceAll("currentColor", p.tint))
      }
      style={{ width: p.size, height: p.size }}
    />
  );
}
const heights = [5, 9, 14, 9, 5];
const BARS = { loading: [0, 1, 2, 3], playing: [0, 1, 2, 3, 4] } as const;

export function ReadIcon(p: { active: boolean; loading: boolean; size?: number }) {
  const elapsed = signal(0);
  effect(() => {
    if (!p.active || reduceMotion()) return;
    const start = Date.now();
    elapsed.set(0);
    const timer = setInterval(() => elapsed.set(Date.now() - start), 33);
    return () => clearInterval(timer);
  });
  const opacity = (i: number) => {
    if (reduceMotion()) return 0.6;
    const t = (elapsed() - 150 * i) % 1000;
    return t < 0 || t > 600 ? 0.3 : 0.65 - 0.35 * Math.cos((Math.PI * t) / 300);
  };
  const height = (i: number) =>
    heights[i] *
    (reduceMotion() ? 1 : 0.7 + 0.3 * Math.cos(2 * Math.PI * (elapsed() / 900 - i / 5)));
  return (
    <If
      when={p.active}
      else={<SpeechIcon name="speaker-outline" tint={colors.muted} size={p.size ?? 16} />}
    >
      <View
        style={{
          width: p.size ?? 16,
          height: p.size ?? 16,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: p.loading ? 2 : 1.5,
        }}
      >
        <Each of={p.loading ? BARS.loading : BARS.playing}>
          {(i) => (
            <View
              style={{
                backgroundColor: p.loading ? colors.muted : colors.accent,
                width: p.loading ? 2 : 1.5,
                height: p.loading ? 5 : height(i()),
                opacity: p.loading ? opacity(i()) : 1,
                borderRadius: 1,
              }}
            />
          )}
        </Each>
      </View>
    </If>
  );
}

// Harness StateDot appearance="step", size=16.
export function StepDot(p: { state: string }) {
  const done = () => ["complete", "ready", "standby"].includes(p.state);
  const color = () => (done() ? colors.up : p.state === "failed" ? colors.danger : undefined);
  return (
    <If
      when={["checking", "downloading", "loading", "waking", "cancelling", "running"].includes(
        p.state,
      )}
      else={
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 8,
            borderWidth: 1.5,
            borderColor: color() ?? colors.muted,
            backgroundColor: color(),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <If when={done()}>
            <SpeechIcon name="check-outline" size={14} tint={colors.surface} />
          </If>
        </View>
      }
    >
      <Spinner size={16} tint={colors.muted} />
    </If>
  );
}
