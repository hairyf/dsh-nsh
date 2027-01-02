import { computed, effect, linkedSignal, signal, Text, View, type ViewRef } from "nsh";
import { Switch } from "nsh/base";
import { Note, translator } from "../../../../client/app/pages/layout";
import { buttonLabel, Card, dialogText } from "../../../../client/components/gallery-ui";
import { switchHitSlop, switchLook } from "../../../../client/components/gallery-ui/look/switch";
import { ConfigurationPage } from "../../../../client/app/pages/configuration-page";
import type { AppPluginAdapter } from "@dsh-nsh/extensions";
import { cuaAnimationsMeta as meta } from "../meta";
import {
  loadAnimationPreference,
  saveAnimationPreference,
  type AnimationPreference,
} from "../shared/preference";

type Props = Parameters<NonNullable<AppPluginAdapter["configuration"]>["render"]>[0];

export function AnimationSettings(props: Props) {
  const { store } = props;
  const t = translator(store);
  const owner = computed(() => {
    const { connected, dshPid } = store.runtime();
    return connected ? JSON.stringify([store.deviceScope(), dshPid]) : null;
  });
  const preference = linkedSignal((): AnimationPreference | null => {
    owner();
    return null;
  });
  const pending = linkedSignal(() => !!owner());
  const failure = linkedSignal((): "read" | "write" | null => {
    owner();
    return null;
  });
  const description = signal<ViewRef | null>(null);
  const visible = () => preference()?.visible !== false;
  const look = switchLook(visible);
  let generation = 0;

  async function refresh(failedWrite = false, initial = false) {
    const scope = owner();
    const token = ++generation;
    if (!scope) return;
    if (!initial) {
      failure.set(null);
      pending.set(true);
    }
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
    void refresh(false, true);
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
      inlineTitle={props.inline ? t("设置", "Settings") : undefined}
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
            "电脑操作已启用，当前设备的 DSH 未提供原生动画服务。",
            "Computer use is enabled. The DSH host on this device has no native animator available.",
          )}
        />
      </If>
      <If when={!!preference()}>
        <View style={{ gap: 12 }}>
          <Text style={buttonLabel()}>
            {t("偏好设置", "Preferences")}
          </Text>
          <Card flush>
            <View
              testID="cua-animation-row"
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 12,
                alignItems: "center",
                padding: 16,
              }}
            >
              <View testID="cua-animation-copy" style={{ flex: 1, minWidth: 140, gap: 4 }}>
                <Text style={buttonLabel()}>
                  {label()}
                </Text>
                <Text
                  ref={description.set}
                  style={dialogText()}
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
          </Card>
        </View>
      </If>
      {props.components}
    </ConfigurationPage>
  );
}
