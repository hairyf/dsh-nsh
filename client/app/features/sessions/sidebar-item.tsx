import { signal, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import type { SidebarPluginItem } from "../../../inject/app-types";
import { colors, Icon, Tip } from "../../../components/gallery-ui";
import {
  feedback,
  Glyph,
  type GlyphName,
  label,
  pointer,
  rowHeight,
  rowStyle,
  Tool,
} from "./controls";

export const sidebarItemHeight = (rail: boolean) => (rail ? 40 : rowHeight);

export function SidebarItem(p: {
  testID: string;
  icon: GlyphName;
  iconID?: string;
  renderIcon?: SidebarPluginItem["renderIcon"];
  trailing?: JSX.Element;
  renderAction?: (hovered: () => boolean) => JSX.Element;
  pin?: { pinned: boolean; label: string; toggle: () => void };
  label: string;
  selected?: boolean;
  disabled?: boolean;
  rail: boolean;
  press?: () => void;
  chevronID?: string;
}) {
  const hovered = signal(false);
  const tint = () => (p.selected || p.rail ? colors.text : colors.muted);
  const mark = (size: number) => (
    <View
      testID={p.iconID ?? `${p.testID}-icon`}
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      {p.renderIcon?.({ size, tint: tint() }) ?? <Glyph name={p.icon} size={size} tint={tint()} />}
    </View>
  );
  return (
    <Button
      disabled={p.disabled}
      testID={p.testID}
      accessibilityLabel={p.label}
      selected={p.selected}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      tooltip={p.rail ? <Tip label={p.label} placement="right" /> : undefined}
      onPress={p.press}
      {...feedback(p.selected)}
      style={
        p.rail
          ? {
              width: 42,
              height: sidebarItemHeight(true),
              borderRadius: 12,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: p.selected ? colors.sidebarSelected : "transparent",
            }
          : {
              ...rowStyle(p.selected),
              gap: pointer ? 8 : 10,
              paddingHorizontal: 9,
              ...(p.chevronID ? { flex: 1, minWidth: 0 } : {}),
            }
      }
    >
      <If when={p.rail} else={mark(pointer ? 16 : 18)}>
        {mark(19)}
      </If>
      <If when={!p.rail}>
        <Text
          testID={`${p.testID}-label`}
          style={{ ...label(), fontWeight: p.selected ? "600" : "500" }}
        >
          {p.label}
        </Text>
        <If when={!!p.chevronID}>
          <View testID={p.chevronID}>
            <Icon name="chevron" size={16} tint={colors.muted} />
          </View>
        </If>
      </If>
      {p.trailing}
      {p.renderAction?.(hovered)}
      <If when={p.pin && !p.rail && (!p.pin.pinned || !pointer || hovered())}>
        <Tool
          compact
          name={p.pin!.pinned ? "pin-filled" : "pin"}
          testID={p.testID + (p.pin!.pinned ? "-unpin" : "-pin")}
          label={p.pin!.label}
          onPress={p.pin!.toggle}
        />
      </If>
    </Button>
  );
}
