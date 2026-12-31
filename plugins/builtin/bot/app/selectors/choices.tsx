import { signal, Text, View } from "nsh";
import { Checkbox, Radio, RadioGroup } from "nsh/base";
import { Button, colors } from "../../../../../client/components/gallery-ui";
import { DialogSelect } from "./dialog-select";
import type { Translate } from "../contracts";
import {
  checkboxLook,
  CheckboxMark,
  RadioRing,
} from "../../../../../client/components/gallery-ui/look/choice";

export function PickOne(p: {
  id: string;
  t: Translate;
  label: string;
  items: { value: string; title: string; disabled?: boolean; hint?: string }[];
  value: string;
  disabled: boolean;
  pick: (value: string) => void | boolean | Promise<void | boolean>;
}) {
  const open = signal(false),
    saving = signal(false);
  const failure = signal<{ value: string; message: string } | undefined>(undefined);
  const enabled = (id: string) =>
    !p.disabled && !saving() && p.items.some((item) => item.value === id && !item.disabled);
  async function select(id: string) {
    if (!enabled(id)) return;
    failure.set(undefined);
    saving.set(true);
    try {
      if (id !== p.value && (await p.pick(id)) === false)
        throw Error(p.t("保存失败", "Save failed"));
      open.set(false);
    } catch (e) {
      failure.set({
        value: id,
        message: (e instanceof Error ? e.message : String(e)) || p.t("保存失败", "Save failed"),
      });
    } finally {
      saving.set(false);
    }
  }
  return (
    <DialogSelect
      id={p.id}
      t={p.t}
      disabled={p.disabled}
      busy={saving()}
      open={open()}
      label={p.items.find((item) => item.value === p.value)?.title || p.value || p.label}
      accessibilityLabel={p.label}
      items={p.items.map((item) => ({
        id: item.value,
        label: item.title,
        detail: item.hint,
        disabled: item.disabled,
        checked: item.value === p.value,
      }))}
      show={() => {
        failure.set(undefined);
        open.set(true);
      }}
      close={() => open.set(false)}
      select={select}
      footer={() => (
        <If when={saving() || !!failure()}>
          <View style={{ padding: 10, gap: 6 }}>
            <Text style={{ color: colors.muted }}>
              {saving() ? p.t("正在保存…", "Saving…") : failure()?.message}
            </Text>
            <If when={!!failure() && enabled(failure()!.value)}>
              <Button
                testID={p.id + "-retry"}
                variant="ghost"
                size="small"
                label={p.t("重试", "Retry")}
                onPress={() => select(failure()!.value)}
              />
            </If>
          </View>
        </If>
      )}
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
