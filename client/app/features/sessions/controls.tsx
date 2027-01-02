import { platform, Text, type ViewStyle } from "nsh";
import { Button as BaseButton, MenuItem, MenuSeparator } from "nsh/base";
import type { SidebarPluginItem } from "../../../inject/app-types";
import type { LucideName } from "../../../components/gallery-ui/toast-icons";
import {
  alpha,
  colors,
  focusRing,
  Icon,
  type IconName,
  iconButtonLook,
  menuIndicator,
  menuItemGlyph,
  menuItemLabel,
  menuItemLook,
  menuItemSize,
  MenuMark,
  menuSeparator,
  pressFade,
  pressTransition,
  Tip,
} from "../../../components/gallery-ui/index";

export const pointer = platform.desktop;
export const rowHeight = pointer ? 32 : 44;
export const label = () => ({ color: colors.text, flex: 1, minWidth: 0, fontSize: pointer ? 14 : 16, numberOfLines: 1 });
export const feedback = (selected = false) => ({
  activeStyle: pressFade,
  hoverStyle: selected ? undefined : { backgroundColor: alpha(colors.text, 0.05) },
  focusVisibleStyle: focusRing(-2),
});
export const rowStyle = (selected = false): ViewStyle => ({
  height: rowHeight, flexDirection: "row", gap: 6, alignItems: "center", borderRadius: 8,
  paddingHorizontal: 8, backgroundColor: selected ? colors.sidebarSelected : "transparent", ...pressTransition(),
});

const aliases = {
  unarchive: "archive-restore",
  "more-vertical": "ellipsis-vertical",
  "pin-filled": "pin",
  compose: "square-pen",
} as const satisfies Record<string, LucideName>;
export type GlyphName = IconName | keyof typeof aliases | LucideName;

export function Glyph(props: { name: GlyphName; size?: number; tint?: string }) {
  return (
    <Icon
      name={aliases[props.name as keyof typeof aliases] ?? props.name}
      filled={props.name === "pin-filled" || undefined}
      size={props.size ?? 16}
      tint={props.tint ?? colors.muted}
    />
  );
}

export function Tool(props: {
  side?: number;
  compact?: boolean; disabled?: boolean; name: GlyphName; label: string; testID?: string; onPress?: () => void; selected?: boolean;
  renderIcon?: SidebarPluginItem["renderIcon"];
}) {
  const look = iconButtonLook({ on: () => props.selected });
  const compact = pointer && props.compact;
  const size = compact ? 14 : pointer ? 16 : 18;
  const tint = () => props.selected ? colors.text : colors.muted;
  return (
    <BaseButton
      disabled={props.disabled}
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={<Tip label={props.label} />}
      onPress={props.onPress}
      selected={props.selected}
      {...look}
      style={
        compact
          ? { ...look.style, width: 22, height: 22, borderRadius: 5 }
          : props.side
            ? { ...look.style, width: props.side, height: props.side }
            : look.style
      }
    >
      {props.renderIcon?.({ size, tint: tint() }) ?? (
        <Glyph name={props.name} size={size} tint={tint()} />
      )}
    </BaseButton>
  );
}

export function Action(props: {
  icon?: IconName;
  label: string; onSelect: () => void; testID?: string; checked?: boolean; danger?: boolean; disabled?: boolean;
}) {
  return (
    <MenuItem
      testID={props.testID}
      accessibilityLabel={props.label}
      onSelect={props.onSelect}
      disabled={props.disabled}
      checked={props.checked}
      destructive={props.danger}
      indicatorClass={menuIndicator}
      indicator={
        props.checked === undefined ? undefined : (
          <MenuMark size={menuItemSize.icon} tint={colors.text} />
        )
      }
      {...menuItemLook()}
    >
      <If when={props.icon}>
        <Icon name={props.icon!} {...menuItemGlyph()} />
      </If>
      <Text style={menuItemLabel({ danger: props.danger })}>{props.label}</Text>
    </MenuItem>
  );
}

export function Separator() {
  return <MenuSeparator style={menuSeparator()} />;
}
