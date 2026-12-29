import { signal, Text, View } from "nsh";
import { Input, Select, Switch } from "nsh/base";
import { colors, fieldLook, fieldText, Icon } from "../../../components/gallery-ui/index";
import { listboxProps, Picker, OptionRow } from "../../../components/gallery-ui/look/listbox";
import { switchLook } from "../../../components/gallery-ui/look/switch";

export const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;

export function Search(p: { value: string; hint: string; testID: string; change: (v: string) => void }) {
  return <View {...fieldLook()}>
    <View testID={`${p.testID}-icon`} style={{ width: 32, alignItems: "center", justifyContent: "center" }}><Icon name="search" size={15} tint={colors.muted} /></View>
    <Input testID={p.testID} value={p.value} placeholder={p.hint} accessibilityLabel={p.hint}
      autoCorrect={false} autoCapitalize="none" style={fieldText({ inWell: true })} onChange={e => p.change(e.value)} />
  </View>;
}

export function SettingsTrigger(p: { title: string }) {
  return (
    <View hoverStyle={{ backgroundColor: colors.sidebarSelected }}
      style={{ flexDirection: "row", gap: 10, paddingHorizontal: 12, paddingVertical: 9, alignItems: "center", alignSelf: "flex-start", borderRadius: 8, backgroundColor: colors.well, maxWidth: 280, flexShrink: 1 }}>
      <Text style={{ fontSize: 13, color: colors.text, flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" }}>{p.title}</Text>
      <Icon name="chevron-down" size={16} tint={colors.muted} />
    </View>
  );
}

export function Choice(p: {
  label: string;
  items: { value: string; title: string; disabled?: boolean }[];
  value: string;
  change: (value: string) => void;
  disabled?: boolean;
  settings?: boolean;
}) {
  const open = signal(false);
  const title = () => p.items.find((item) => item.value === p.value)?.title || p.label;
  return (
    <Select
      {...listboxProps()}
      items={p.items}
      value={p.value}
      disabled={p.disabled || !p.items.length}
      accessibilityLabel={p.label}
      onChange={({ value }) => {
        if (value != null) p.change(value);
      }}
      onOpenChange={(e) => open.set(e.open)}
      renderItem={(item) => <OptionRow item={item} />}
      trigger={
        p.settings ? <SettingsTrigger title={title()} /> : <Picker title={title()} open={open()} />
      }
    />
  );
}

export function Flag(p: { label: string; value: boolean; change: (value: boolean) => void; disabled?: boolean; hideLabel?: boolean }) {
  const look = switchLook(() => p.value);
  return <View style={row}>
    <If when={!p.hideLabel}><Text style={{ flex: 1, fontSize: 14, color: colors.text }}>{p.label}</Text></If>
    <Switch checked={p.value} disabled={p.disabled} accessibilityLabel={p.label} onChange={({ checked }) => p.change(checked)}
      trackClass={look.trackClass} trackStyle={look.trackStyle} thumbClass={look.thumbClass} thumbStyle={look.thumbStyle} />
  </View>;
}
