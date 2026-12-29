import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import type { SidebarPluginItem } from "../../../inject/app-types";
import { colors, Icon, Tip } from "../../../components/gallery-ui";
import { feedback, Glyph, type GlyphName, label, pointer, rowStyle } from "./controls";

export const sidebarItemHeight = (rail: boolean) => rail ? 40 : pointer ? 36 : 44;

export function SidebarItem(p: {
  testID: string;
  icon: GlyphName;
  iconID?: string;
  renderIcon?: SidebarPluginItem["renderIcon"];
  trailing?: JSX.Element;
  label: string;
  selected?: boolean;
  disabled?: boolean;
  rail: boolean;
  press?: () => void;
  chevronID?: string;
}) {
  const tint = () => p.selected || p.rail ? colors.text : colors.muted;
  const mark = (size: number) => (
    <View testID={p.iconID ?? `${p.testID}-icon`} style={{ width: size, height: size, flexShrink: 0 }}>
      {p.renderIcon?.({ size, tint: tint() }) ?? <Glyph name={p.icon} size={size} tint={tint()} />}
    </View>
  );
  return <Button disabled={p.disabled} testID={p.testID} accessibilityLabel={p.label} selected={p.selected}
    tooltip={p.rail ? <Tip label={p.label} placement="right" /> : undefined} onPress={p.press}
    {...feedback(p.selected)}
    style={p.rail ? {
      width: 42, height: sidebarItemHeight(true), borderRadius: 12, alignItems: "center", justifyContent: "center",
      backgroundColor: p.selected ? colors.sidebarSelected : "transparent",
    } : {
      ...rowStyle(p.selected), height: sidebarItemHeight(false), gap: 10, paddingHorizontal: 9,
      ...(p.chevronID ? { flex: 1, minWidth: 0 } : {}),
    }}>
    <If when={p.rail} else={mark(18)}>{mark(19)}</If>
    <If when={!p.rail}>
      <Text testID={`${p.testID}-label`} style={{ ...label(), fontWeight: p.selected ? "600" : "500" }}>{p.label}</Text>
      <If when={!!p.chevronID}>
        <View testID={p.chevronID}><Icon name="chevron" size={16} tint={colors.muted} /></View>
      </If>
    </If>
    {p.trailing}
  </Button>;
}
