import { computed, linkedSignal, platform, Text, View } from "nsh";
import { Button, Slider } from "nsh/base";
import { colors, sliderFill, sliderLook } from "../../components/gallery-ui";
import { choiceLabel } from "../../shared/choice-labels";
import type { DshStore } from "../../shared/app-store";

// Keep the model's advertised order. The first stop clears the override, even
// on models which offer an explicit 'off' or 'auto' level of their own.
export function EffortSlider(p: { store: DshStore }) {
  const zh = () => p.store.settings().lang === "zh-CN";
  const title = () => (zh() ? "推理等级" : "Reasoning effort");
  const levels = computed(() => ["", ...new Set(p.store.currentModel()?.efforts?.filter(Boolean))]);
  const current = () =>
    p.store.activeSessionId() ? p.store.transcript().effort : p.store.settings().defaultEffort;
  const selected = linkedSignal(() => Math.max(0, levels().indexOf(current())));
  const disabled = () => p.store.syncing() || p.store.sending();
  function label(id: string) {
    if (!id) return zh() ? "默认" : "Default";
    if (!zh() && id === "xhigh") return "XHigh";
    return choiceLabel("effort", id, p.store.settings().lang);
  }
  function commit(index: number) {
    const entry = p.store.currentModel();
    const id = levels()[index];
    if (entry && id !== undefined && !disabled() && id !== (current() ?? "")) {
      p.store.selectModel(entry.provider, entry.id, id);
    }
    selected.set(Math.max(0, levels().indexOf(current())));
  }
  return (
    <If when={levels().length > 1}>
      <View testID="chat-effort-options" class="gap-1 px-2 py-2">
        <Text class="text-xs text-muted-foreground">{title()}</Text>
        <View
          style={{ paddingHorizontal: Math.max(0, (zh() ? 14 : 20) - (platform.desktop ? 7 : 10)) }}
        >
          <Slider
            {...sliderLook()}
            testID="chat-effort-slider"
            accessibilityLabel={title()}
            min={0}
            max={levels().length - 1}
            step={1}
            disabled={disabled()}
            value={selected()}
            rangeStyle={sliderFill(0, selected())}
            onChange={({ value }) => selected.set(Number(value))}
            onChangeEnd={({ value }) => commit(Number(value))}
          />
        </View>
        <View class="flex-row items-center justify-between">
          <Each of={levels()} key={(id) => id || "inherit"}>
            {(id, index) => (
              <Button
                testID={"chat-effort-" + (id() || "inherit")}
                accessibilityLabel={label(id())}
                selected={selected() === index()}
                disabled={disabled()}
                class="h-6 items-center justify-center rounded-md hover:bg-muted"
                style={{ width: zh() ? 28 : 40, flexShrink: 1 }}
                onPress={() => commit(index())}
              >
                <Text
                  style={{
                    fontSize: 11,
                    numberOfLines: 1,
                    color: selected() === index() ? colors.text : colors.muted,
                  }}
                >
                  {label(id())}
                </Text>
              </Button>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}
