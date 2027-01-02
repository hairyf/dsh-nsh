import { computed, linkedSignal, platform, Text, View } from "nsh";
import { Button, Slider } from "nsh/base";
import { EffortFlow } from "./effort-flow";
import { colors, sliderLook } from "../../components/gallery-ui";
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
  const power = () => selected() / Math.max(1, levels().length - 1);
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
        <Text class="text-sm text-foreground">{title()}</Text>
        <View class="justify-center">
          <View
            style={{
              position: "absolute",
              left: 6,
              right: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: colors.track,
              pointerEvents: "none",
            }}
          >
            <If when={selected() > 0}>
              <View
                style={{
                  width: (power() * 100 + "%") as `${number}%`,
                  height: 6,
                  borderRadius: 3,
                  overflow: "hidden",
                  backgroundColor: colors.accentFill,
                }}
              >
                <EffortFlow power={power()} />
              </View>
            </If>
            <View
              class="absolute inset-0 flex-row items-center justify-between"
              style={{ marginHorizontal: -2 }}
            >
              <Each of={levels()}>
                {(_, i) => (
                  <View
                    style={{
                      width: 4,
                      height: 4,
                      borderRadius: 2,
                      backgroundColor: i() <= selected() ? colors.accentFill : colors.muted,
                      opacity: i() <= selected() ? 1 : 0.55,
                    }}
                  />
                )}
              </Each>
            </View>
          </View>
          <Slider
            {...sliderLook()}
            testID="chat-effort-slider"
            accessibilityLabel={title()}
            min={0}
            max={levels().length - 1}
            step={1}
            disabled={disabled()}
            value={selected()}
            trackClass={
              platform.desktop
                ? "h-5 px-[6px] justify-center cursor-pointer"
                : "h-8 px-[6px] justify-center"
            }
            indicatorStyle={{ backgroundColor: "transparent" }}
            thumbStyle={{
              height: 16,
              width: 16,
              borderWidth: 2,
              borderColor: colors.accentFill,
              backgroundColor: colors.onAccent,
              boxShadow: "0 2px 5px rgba(0,0,0,0.16)",
            }}
            onChange={({ value }) => selected.set(Number(value))}
            onChangeEnd={({ value }) => commit(Number(value))}
          />
        </View>
        <View
          class="flex-row items-center justify-between"
          style={{ marginHorizontal: zh() ? -8 : -14 }}
        >
          <Each of={levels()} key={(id) => id || "inherit"}>
            {(id, index) => (
              <Button
                testID={"chat-effort-" + (id() || "inherit")}
                accessibilityLabel={label(id())}
                selected={selected() === index()}
                disabled={disabled()}
                class="h-6 items-center justify-center"
                style={{ width: zh() ? 28 : 40, flexShrink: 1 }}
                onPress={() => commit(index())}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: selected() === index() ? "500" : "400",
                    numberOfLines: 1,
                    color: selected() === index() ? colors.accentFill : colors.muted,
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
