import { computed, effect, signal, Text, View, type ViewRef } from "nsh";
import { Switch } from "nsh/base";
import { Note, translator } from "../../../../client/app/pages/layout";
import { colors } from "../../../../client/components/gallery-ui";
import { switchHitSlop, switchLook } from "../../../../client/components/gallery-ui/look/switch";
import { ConfigurationPage } from "../../configuration-page";
import type { AppPluginAdapter } from "../../types";
import { cuaAnimationsMeta as meta } from "../meta";
import {
  loadAnimationPreference,
  saveAnimationPreference,
  type AnimationPreference,
} from "../preference";

type Props = Parameters<NonNullable<AppPluginAdapter["configuration"]>["render"]>[0];

export function AnimationSettings(props: Props) {
  const { store } = props;
  const t = translator(store);
  const owner = computed(() => {
    const { connected, dshPid } = store.runtime();
    return connected ? JSON.stringify([store.deviceScope(), dshPid]) : null;
  });
  const preference = signal<AnimationPreference | null>(null);
  const pending = signal(false);
  const failure = signal<"read" | "write" | null>(null);
  const description = signal<ViewRef | null>(null);
  const visible = () => preference()?.visible !== false;
  const look = switchLook(visible);
  let generation = 0;

  async function refresh(failedWrite = false) {
    const scope = owner();
    const token = ++generation;
    failure.set(null);
    if (!scope) {
      pending.set(false);
      return;
    }
    pending.set(true);
    try {
      const value = await loadAnimationPreference(store);
      if (generation !== token || scope !== owner()) return;
      preference.set(value);
      if (failedWrite && value) failure.set("write");
    } catch {
      if (generation !== token || scope !== owner()) return;
      preference.set(null);
      failure.set("read");
    } finally {
      if (generation === token) pending.set(false);
    }
  }

  effect(() => {
    preference.set(null);
    void refresh();
    return () => {
      generation++;
    };
  });

  async function change(checked: boolean) {
    const current = preference();
    const scope = owner();
    if (!scope || pending() || !current?.writable) return;
    const token = ++generation;
    pending.set(true);
    failure.set(null);
    try {
      const saved = await saveAnimationPreference(store, current, checked);
      if (generation === token && owner() === scope) preference.set(saved);
    } catch {
      if (generation !== token || owner() !== scope) return;
      // A conflict or lost response requires a fresh revision before a second edit.
      await refresh(true);
    } finally {
      if (generation === token) pending.set(false);
    }
  }

  const label = () => t("显示操作动画", "Show operation animations");
  return (
    <ConfigurationPage
      id={meta.id}
      compact={props.compact}
      title={t(meta.title.zh, meta.title.en)}
      description=""
      refreshLabel={t("重新检测", "Check again")}
      busy={pending() || !owner()}
      refresh={() => void refresh()}
      backLabel={t("返回插件", "Back to plugins")}
      back={props.back}
    >
      <If when={!owner()}>
        <Note text={t("设备未连接", "Device disconnected")} />
      </If>
      <If when={failure() === "read"}>
        <Note
          error
          text={t(
            "无法读取动画偏好设置，请重新检测。",
            "Could not read animation preferences. Check again.",
          )}
        />
      </If>
      <If when={!!owner() && !pending() && !preference() && !failure()}>
        <Note
          text={t(
            "当前设备未提供自动电脑操作动画。",
            "Computer use animations are unavailable on this device.",
          )}
        />
      </If>
      <If when={!!preference() || pending()}>
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "500", color: colors.text }}>
            {t("偏好设置", "Preferences")}
          </Text>
          <View
            style={{
              borderWidth: 0.5,
              borderRadius: 12,
              borderColor: colors.line,
              backgroundColor: colors.surface,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 12,
                minHeight: 80,
                alignItems: "center",
                padding: 16,
              }}
            >
              <View style={{ flex: 1, minWidth: 140, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
                  {label()}
                </Text>
                <Text
                  ref={description.set}
                  style={{ fontSize: 13, lineHeight: 21, color: colors.muted }}
                >
                  {t(
                    "为虚拟指针显示动画效果。这会给指针操作增加一定延迟并占用额外性能开销，关闭可获得更快的执行速度。",
                    "Animate the virtual cursor during actions. Adds a brief delay to pointer actions and uses extra resources; turn off for better performance.",
                  )}
                </Text>
              </View>
              <Switch
                testID="cua-animation-switch"
                accessibilityLabel={label()}
                accessibilityDescribedBy={description()}
                checked={visible()}
                disabled={pending() || !preference()?.writable}
                onChange={({ checked }) => void change(checked)}
                hitSlop={switchHitSlop()}
                style={{ opacity: preference() ? 1 : 0 }}
                trackClass={look.trackClass}
                trackStyle={look.trackStyle}
                thumbClass={look.thumbClass}
                thumbStyle={look.thumbStyle}
              />
            </View>
            <If when={failure() === "write"}>
              <View role="alert" style={{ padding: 16 }}>
                <Note
                  error
                  text={t(
                    "无法更新设置：设置未保存，请重试",
                    "Could not update setting: The setting was not saved. Try again.",
                  )}
                />
              </View>
            </If>
          </View>
        </View>
      </If>
    </ConfigurationPage>
  );
}
