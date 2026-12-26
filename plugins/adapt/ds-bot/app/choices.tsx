import { signal, Text, View } from "nsh";
import { Checkbox, Radio, RadioGroup, Select, type SelectItem } from "nsh/base";
import { Button, colors } from "../../../../client/components/gallery-ui";
import { selectorFieldSize } from "../../../../client/app/ui/conversation-trigger";
import {
  listboxProps,
  Picker,
  OptionRow,
} from "../../../../client/components/gallery-ui/look/listbox";
import {
  checkboxLook,
  CheckboxMark,
  RadioRing,
} from "../../../../client/components/gallery-ui/look/choice";

type Translate = (zh: string, en: string) => string;
export function PickOne(p: {
  id: string;
  t: Translate;
  label: string;
  items: SelectItem[];
  value: string;
  disabled: boolean;
  pick: (value: string) => void;
  search?: string;
  pending?: boolean;
  error?: string;
  retry?: () => void;
  reset?: () => void;
  load?: () => void;
  empty?: string;
}) {
  const open = signal(false);
  return (
    <Select
      {...listboxProps()}
      style={selectorFieldSize}
      testID={p.id}
      items={p.items}
      value={p.value}
      disabled={p.disabled}
      accessibilityLabel={p.label}
      searchable={!!p.search}
      searchPlaceholder={p.search}
      searchAccessibilityLabel={p.search}
      searchTestID={p.id + "-search"}
      onChange={({ value }) => {
        if (value !== null) p.pick(value);
      }}
      onOpenChange={(e) => {
        open.set(e.open);
        if (e.open) p.load?.();
      }}
      renderItem={(item) => <OptionRow item={item} />}
      trigger={
        <Picker
          style={{ minWidth: 0 }}
          title={p.items.find((x) => x.value === p.value)?.title || p.value || p.label}
          open={open()}
          disabled={p.disabled}
        />
      }
      empty={
        <View style={{ padding: 12, gap: 8 }}>
          <Text style={{ color: colors.muted }}>
            {p.pending
              ? p.t("加载中…", "Loading…")
              : p.error ||
                (p.items.length
                  ? p.t("无匹配项", "No matches")
                  : p.empty || p.t("暂无选项", "No options"))}
          </Text>
          <If when={!!p.reset && !p.pending && !p.items.length}>
            <Button
              variant="ghost"
              label={p.t("恢复 DSH 默认值", "Reset to DSH default")}
              onPress={() => p.reset?.()}
            />
          </If>
          <If when={!!p.retry && !p.pending && !p.items.length}>
            <Button
              testID={p.id + "-retry"}
              label={p.t("重试", "Retry")}
              onPress={() => p.retry?.()}
            />
          </If>
        </View>
      }
    />
  );
}
const row = { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 } as const;
export function Check(p: {
  id?: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  change: () => void;
}) {
  return (
    <Checkbox
      testID={p.id}
      checked={p.checked}
      disabled={p.disabled}
      onChange={p.change}
      accessibilityLabel={p.label}
      class="group"
      style={row}
      {...checkboxLook()}
      indicator={<CheckboxMark mark={p.checked ? "check" : null} />}
    >
      <Text style={{ flex: 1, color: colors.text }}>{p.label}</Text>
    </Checkbox>
  );
}
export function Answers(p: {
  label: string;
  options: { label: string }[];
  selected: string[];
  multi: boolean;
  disabled: boolean;
  pick: (label: string) => void;
}) {
  return (
    <If
      when={p.multi}
      else={
        <RadioGroup accessibilityLabel={p.label}>
          <Each of={p.options} key={(o) => o.label}>
            {(o) => (
              <Radio
                class="group"
                checked={p.selected.includes(o().label)}
                disabled={p.disabled}
                onChange={() => p.pick(o().label)}
                style={row}
              >
                <RadioRing on={p.selected.includes(o().label)} disabled={p.disabled} />
                <Text style={{ flex: 1, color: colors.text }}>{o().label}</Text>
              </Radio>
            )}
          </Each>
        </RadioGroup>
      }
    >
      <Each of={p.options} key={(o) => o.label}>
        {(o) => (
          <Check
            label={o().label}
            checked={p.selected.includes(o().label)}
            disabled={p.disabled}
            change={() => p.pick(o().label)}
          />
        )}
      </Each>
    </If>
  );
}
