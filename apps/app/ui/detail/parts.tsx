import { type JSX, Text, type TextStyle, View } from "nsh";
import { alpha, colors, Icon, type IconName } from "../../../../components/gallery-ui";
import type { DshStore } from "../../../../shared/app-store";
import type { projectTurns } from "./session-data";

export type DetailData = {
  store: DshStore;
  t: (zh: string, en: string) => string;
  data: () => ReturnType<typeof projectTurns>;
  now: () => number;
};
export const row = { flexDirection: "row", alignItems: "center", gap: 10 } as const;
export const note = (): TextStyle => ({ fontSize: 12, lineHeight: 18, color: colors.muted, fontVariant: ["tabular-nums"] });
export const body = () => ({ fontSize: 14, lineHeight: 21, color: colors.text });
export const card = () => ({
  backgroundColor: alpha(colors.surface, .88), borderColor: alpha(colors.text, .06), borderWidth: .5,
  borderRadius: 12, borderCurve: "continuous", overflow: "hidden",
} as const);

export function Group(p: { title?: string; trailing?: JSX.Element; children: JSX.Element }) {
  return <View style={{ gap: 7 }}>
    <If when={p.title}><View style={{ ...row, marginHorizontal: 8 }}>
      <Text style={{ ...note(), flex: 1, fontSize: 13, fontWeight: "600" }}>{p.title}</Text>{p.trailing}
    </View></If>
    <View style={card()}>{p.children}</View>
  </View>;
}

export function Empty(p: { icon: IconName; title: string; hint?: string }) {
  return <View style={{ paddingVertical: 40, paddingHorizontal: 18, gap: 8, alignItems: "center" }}>
    <Icon name={p.icon} size={30} tint={colors.muted} />
    <Text style={{ ...body(), textAlign: "center", fontWeight: "600" }}>{p.title}</Text>
    <If when={p.hint}><Text style={{ ...note(), textAlign: "center", userSelect: "text" }}>{p.hint}</Text></If>
  </View>;
}

export function Track(p: { fraction: number; start?: number; height?: number }) {
  return <View style={{ height: p.height ?? 6, borderRadius: 3, backgroundColor: alpha(colors.text, .07), overflow: "hidden" }}>
    <View style={{ height: "100%", borderRadius: 3, backgroundColor: alpha(colors.text, .65),
      marginLeft: `${100 * (p.start ?? 0)}%`, width: `${100 * Math.min(p.fraction, 1)}%` }} />
  </View>;
}

export function Figures(p: { values: string[][]; small?: boolean }) {
  return <View style={{ flexDirection: "row", gap: 4 }}>
    <Each of={p.values} key="index">{v => <View style={{ flex: 1, gap: 3 }}>
      <Text style={{ color: colors.text, fontSize: p.small ? 17 : 20, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{v()[0]}</Text>
      <Text style={note()}>{v()[1]}</Text>
    </View>}</Each>
  </View>;
}
