import { type JSX, signal, Text, View } from "nsh";
import { Input, Select } from "nsh/base";
import { colors, Icon, inputLook } from "../gallery-ui/index";
import { listboxProps, Picker, OptionRow } from "../gallery-ui/look/listbox";

export function Note(p: { text: string; error?: boolean }) {
  return (
    <Text style={{ fontSize: 13, lineHeight: 19, color: p.error ? colors.danger : colors.muted }}>
      {p.text}
    </Text>
  );
}

export function Actions(p: { children: JSX.Element; end?: boolean }) {
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: p.end ? "flex-end" : "flex-start",
        gap: 8,
      }}
    >
      {p.children}
    </View>
  );
}

export function Field(p: {
  label?: string;
  hint?: string;
  value: string;
  change: (value: string) => void;
  secret?: boolean;
  multiline?: boolean;
  testID?: string;
}) {
  const look = inputLook({
    multiline: p.multiline,
    style: p.multiline ? { height: 106 } : undefined,
  });
  return (
    <View style={{ gap: 6 }}>
      <If when={p.label}>
        <Note text={p.label!} />
      </If>
      <Input
        {...look}
        testID={p.testID}
        accessibilityLabel={p.label ?? p.hint}
        value={p.value}
        placeholder={p.hint}
        masked={p.secret}
        multiline={p.multiline}
        autoCapitalize="none"
        autoCorrect={false}
        onChange={({ value }) => p.change(value)}
      />
    </View>
  );
}

export function SettingsTrigger(p: { title: string }) {
  return (
    <View
      hoverStyle={{ backgroundColor: colors.sidebarSelected }}
      style={{
        flexDirection: "row",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        alignItems: "center",
        alignSelf: "flex-start",
        borderRadius: 8,
        backgroundColor: colors.well,
        maxWidth: 280,
        flexShrink: 1,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          color: colors.text,
          flexShrink: 1,
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {p.title}
      </Text>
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
