import { Canvas, Text, type ViewStyle } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { alpha, colors, Icon, Tip } from "../../components/gallery-ui";
import { chrome } from "../config/layout";

export function glass(){return {backgroundColor:alpha(colors.surface,.94),borderRadius:12,borderColor:alpha(colors.text,.08),borderWidth:.5,
  boxShadow:"0 2px 8px rgba(0,0,0,0.055), 0 0.5px 2px rgba(0,0,0,0.05)",backdropFilter:"blur(20px)"};}

export function dockSurface(radius: number = chrome.composerRadius): ViewStyle {
  return {
    backgroundColor: colors.surface, borderRadius: radius, borderCurve: "continuous",
    boxShadow: `0 1px 3px ${alpha("#000000", 0.06)}, 0 3px 14px ${alpha("#000000", 0.05)}`,
  };
}

export const dockRow: ViewStyle = { flexDirection: "row", alignItems: "center", height: 36, paddingHorizontal: 10, gap: 9 };

type TriggerProps = {
  testID: string;
  label: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress: () => void;
};

export function DockChoice(p: TriggerProps) {
  return <BaseButton disabled={p.disabled} testID={p.testID} accessibilityLabel={p.accessibilityLabel ?? p.label}
    onPress={p.onPress} hoverStyle={{backgroundColor:colors.raised}}
    style={{...dockSurface(),...dockRow,height:34,gap:6,flexShrink:0,maxWidth:"100%"}}>
    <Text style={{fontSize:13,color:colors.text,numberOfLines:1,flexShrink:1}}>{p.label}</Text>
    <Icon name="chevron-down" size={16} tint={colors.muted}/>
  </BaseButton>;
}

function Shield() {
  return (
    <Canvas style={{ width: 16, height: 16, pointerEvents: "none" }} draw={(c) => {
      c.strokeStyle = colors.text;
      c.lineWidth = 1.3;
      c.lineJoin = "round";
      c.beginPath();
      c.moveTo(8, 1.4);
      c.lineTo(13.3, 3.5);
      c.lineTo(13.3, 7.2);
      c.quadraticCurveTo(13.3, 11.8, 8, 14.5);
      c.quadraticCurveTo(2.7, 11.8, 2.7, 7.2);
      c.lineTo(2.7, 3.5);
      c.closePath();
      c.stroke();
    }} />
  );
}

export function PermissionTrigger(p: TriggerProps & { inline?: boolean; compact?: boolean }) {
  return (
    <BaseButton testID={p.testID} disabled={p.disabled} accessibilityLabel={p.accessibilityLabel ?? p.label}
      onPress={p.onPress} hoverStyle={{ backgroundColor: colors.raised }}
      style={p.inline ? { ...dockRow, height: 28, gap: 4, paddingHorizontal: 6, borderRadius: 6 }
        : { ...dockSurface(), ...dockRow, height: 34, gap: 6, maxWidth: "55%", flexShrink: 1 }}>
      <Shield />
      <If when={!p.compact}>
        <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text, flexShrink: 1, numberOfLines: 1 }}>{p.label}</Text>
      </If>
      <Icon name={p.inline ? "chevron-down" : "chevron"} size={p.inline ? 12 : 16} tint={colors.muted} />
    </BaseButton>
  );
}

// Form fields share the dock width cap; the composer still sizes to its label.
export const selectorFieldSize: ViewStyle = { width: 250, maxWidth: "100%", minWidth: 0, alignSelf: "flex-start" };

export function ModelTrigger(
  props: TriggerProps & { dock?: boolean; field?: boolean; shield?: boolean },
) {
  const sizing = (): ViewStyle =>
    props.field
      ? selectorFieldSize
      : props.dock
        ? { maxWidth: 250, minWidth: 54 }
        : { minWidth: 112, maxWidth: 144 };
  return (
    <BaseButton
      testID={props.testID}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onPress={props.onPress}
      tooltip={props.dock ? <Tip label={props.label} /> : undefined}
      style={{
        ...glass(),
        ...sizing(),
        height: props.dock ? 34 : 44,
        borderRadius: props.dock ? chrome.composerRadius : 12,
        borderCurve: "continuous",
        flexShrink: 1,
        paddingHorizontal: 10,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
      }}
      hoverStyle={{ backgroundColor: colors.raised }}
    >
      <If when={props.shield}>
        <Shield />
      </If>
      <Text
        style={{
          color: colors.text,
          fontSize: 13,
          numberOfLines: 1,
          flexShrink: 1,
          ...(props.field || !props.dock
            ? { flexGrow: 1, minWidth: 0, textOverflow: "ellipsis" as const }
            : {}),
          ...(props.field ? { flexBasis: 0 } : {}),
        }}
      >
        {props.label}
      </Text>
      <Icon name="chevron-down" tint={colors.muted} size={16} />
    </BaseButton>
  );
}
