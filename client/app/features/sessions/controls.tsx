import { Canvas, platform, Text, type ViewStyle } from "nsh";
import { Button as BaseButton, MenuItem, MenuSeparator } from "nsh/base";
import type { SidebarPluginItem } from "../../../inject/app-types";
import { lucide, LucideIcon, type LucideName } from "../../../components/gallery-ui/toast-icons";
import {
  alpha,
  colors,
  density,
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
export const label = () => ({
  color: colors.text,
  flex: 1,
  minWidth: 0,
  fontSize: pointer ? density.body : 16,
  numberOfLines: 1,
});
export const feedback = (selected = false) => ({
  activeStyle: pressFade,
  hoverStyle: selected ? undefined : { backgroundColor: alpha(colors.text, 0.05) },
  focusVisibleStyle: focusRing(-2),
});
export const rowStyle = (selected = false): ViewStyle => ({
  height: rowHeight, flexDirection: "row", gap: 6, alignItems: "center", borderRadius: 8,
  paddingHorizontal: 8, backgroundColor: selected ? colors.sidebarSelected : "transparent", ...pressTransition(),
});

type Mark = "archive" | "unarchive" | "more-vertical" | "pin" | "pin-filled" | "history" | "monitor" | "ellipsis" | "folder-plus" | "compose";
export type GlyphName = IconName | Mark | LucideName;

// Additional strokes use the gallery icon grid and follow the same theme as Icon.
export function Glyph(props: { name: GlyphName; size?: number; tint?: string }) {
  const extra = () => ["archive", "unarchive", "more-vertical", "pin", "pin-filled", "history", "monitor", "ellipsis", "folder-plus", "compose"].includes(props.name);
  const size = props.size ?? 16;
  if (Object.hasOwn(lucide, props.name)) return <LucideIcon name={props.name as LucideName} size={size} tint={props.tint ?? colors.muted} />;
  return (
    <If when={extra()} else={<Icon name={props.name as IconName} size={size} tint={props.tint ?? colors.muted} />}>
      <Canvas style={{ width: size, height: size, pointerEvents: "none" }} draw={(c, { width }) => {
        c.scale(width / 20, width / 20);
        c.lineWidth = 1.55;
        c.strokeStyle = c.fillStyle = props.tint ?? colors.muted;
        c.lineJoin = c.lineCap = "round";
        c.beginPath();
        switch (props.name) {
          case "pin-filled":
          case "pin":
            c.moveTo(3, 17); c.lineTo(7, 13); c.moveTo(3.5, 9.5); c.lineTo(7, 9);
            c.lineTo(11.5, 4.5); c.lineTo(11, 3); c.lineTo(12, 2); c.lineTo(18, 8);
            c.lineTo(17, 9); c.lineTo(15.5, 8.5); c.lineTo(11, 13); c.lineTo(10.5, 16.5); c.closePath();
            if (props.name === "pin-filled") c.fill();
            break;
          case "history":
            c.arc(10, 10, 7.25, 2.75, 9.8); c.moveTo(2.5, 3.5); c.lineTo(2.5, 7.5); c.lineTo(6.5, 7.5);
            c.moveTo(10, 6); c.lineTo(10, 10); c.lineTo(13, 12);
            break;
          case "monitor":
            c.roundRect(2, 3, 16, 11, 2); c.moveTo(10, 14); c.lineTo(10, 17); c.moveTo(6, 17); c.lineTo(14, 17);
            break;
          case "archive":
          case "unarchive": {
            c.roundRect(2, 3, 16, 14, 2);
            c.moveTo(2, 6); c.lineTo(18, 6);
            const y = props.name === "archive" ? 14 : 9;
            c.moveTo(10, 23 - y); c.lineTo(10, y);
            c.moveTo(7, 11.5); c.lineTo(10, y); c.lineTo(13, 11.5);
            break;
          }
          case "more-vertical":
            for (const y of [4, 10, 16]) { c.beginPath(); c.arc(10, y, 1.5, 0, Math.PI * 2); c.fill(); }
            return;
          case "ellipsis":
            for (const x of [4, 10, 16]) { c.beginPath(); c.arc(x, 10, 1.3, 0, Math.PI * 2); c.fill(); }
            return;
          case "folder-plus":
            c.moveTo(10, 16); c.lineTo(3.5, 16); c.lineTo(2, 14.5); c.lineTo(2, 5); c.lineTo(3.5, 3.5);
            c.lineTo(8, 3.5); c.lineTo(10, 6); c.lineTo(16.5, 6); c.lineTo(18, 7.5); c.lineTo(18, 10);
            c.moveTo(15, 11.5); c.lineTo(15, 17.5); c.moveTo(12, 14.5); c.lineTo(18, 14.5);
            break;
          case "compose":
            c.moveTo(10, 3.5); c.lineTo(4, 3.5); c.lineTo(2.5, 5); c.lineTo(2.5, 15.5);
            c.lineTo(4, 17); c.lineTo(15, 17); c.lineTo(16.5, 15.5); c.lineTo(16.5, 10);
            c.moveTo(8, 12); c.lineTo(8.5, 9); c.lineTo(15.5, 2); c.lineTo(18, 4.5); c.lineTo(11, 11.5); c.closePath();
            break;
        }
        c.stroke();
      }} />
    </If>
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
