import { Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { colors, fieldLook, fieldText, Icon } from "../../../components/gallery-ui/index";
export { Choice, SettingsTrigger } from "../../../components/native/form";
import { switchLook } from "../../../components/gallery-ui/look/switch";

export const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;

export function Search(p: { value: string; hint: string; testID: string; change: (v: string) => void }) {
  return <View {...fieldLook()}>
    <View testID={`${p.testID}-icon`} style={{ width: 32, alignItems: "center", justifyContent: "center" }}><Icon name="search" size={15} tint={colors.muted} /></View>
    <Input testID={p.testID} value={p.value} placeholder={p.hint} accessibilityLabel={p.hint}
      autoCorrect={false} autoCapitalize="none" style={fieldText({ inWell: true })} onChange={e => p.change(e.value)} />
  </View>;
}

export function Flag(p: { label: string; value: boolean; change: (value: boolean) => void; disabled?: boolean; hideLabel?: boolean }) {
  const look = switchLook(() => p.value);
  return <View style={row}>
    <If when={!p.hideLabel}><Text style={{ flex: 1, fontSize: 14, color: colors.text }}>{p.label}</Text></If>
    <Switch checked={p.value} disabled={p.disabled} accessibilityLabel={p.label} onChange={({ checked }) => p.change(checked)}
      trackClass={look.trackClass} trackStyle={look.trackStyle} thumbClass={look.thumbClass} thumbStyle={look.thumbStyle} />
  </View>;
}
