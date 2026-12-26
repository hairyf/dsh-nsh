import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { alpha, colors, Icon } from "../../components/gallery-ui";

const row = { flexDirection: "row", alignItems: "center" } as const;
export function BreadcrumbItem(p: { label: string; testID: string; current?: boolean; separator?: boolean; icon?: JSX.Element; onPress?: () => void }) {
  const style = { ...row, gap: 4, height: 28, paddingHorizontal: 4, borderRadius: 5 };
  return <View style={{ ...row, gap: 1, flexShrink: p.onPress ? 0 : 1 }}>
    <If when={p.separator}><Icon name="chevron" size={16} tint={colors.faint} /></If>
    <If when={!!p.onPress} else={
      <View testID={p.testID} style={{ ...style, flexShrink: 1 }}>
        {p.icon}<Text style={{ fontSize: 12, color: colors.text, flexShrink: 1, numberOfLines: 1 }}>{p.label}</Text>
      </View>
    }>
      <Button testID={p.testID} accessibilityLabel={p.label} onPress={p.onPress} style={style} hoverStyle={{ backgroundColor: alpha(colors.text, .07) }}>
        {p.icon}<Text style={{ fontSize: 12, color: p.current ? colors.text : colors.muted }}>{p.label}</Text>
      </Button>
    </If>
  </View>;
}
