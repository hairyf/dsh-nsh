import { keymap, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { engineRecovery } from "../../shared/engine-recovery";
import { startupAdvice, startupDetail } from "../../shared/startup-detail";
import { localized } from "../utils/locale";

export function EngineRecovery(props: { store: DshStore }) {
  const { store } = props;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const safe = () => !!store.startupFailure()?.safeMode;
  const message = () => store.startupFailure()?.message ?? "";
  const retry = () => store.ensureRuntime(safe());
  const engine = engineRecovery(store, retry);
  const advice = () => engine.advice() || startupAdvice(message(), (zh, en) => t(en, zh));
  const busy = () => store.starting() || engine.pending();
  const install = () => {
    if (!busy()) void engine.install();
  };
  const check = () => {
    if (!busy()) retry();
  };
  const switchMode = () => {
    if (!busy() && !engine.mismatch()) store.ensureRuntime(!safe());
  };
  const cancel = () => {
    if (!busy()) store.startupFailure.set(null);
  };
  keymap.bind({ i: install, r: check, s: switchMode, escape: cancel }, { when: "always" });
  return (
    <View testID="tui-engine-recovery" class="flex-1 bg-background justify-center px-2">
      <If when={!store.starting()}>
        <Text class="font-mono text-xs font-bold text-foreground">
          {engine.mismatch()
            ? t("Incompatible DSH version", "DSH 版本不兼容")
            : safe()
              ? t("Safe mode failed to start", "安全模式启动失败")
              : t("Local runtime failed to start", "本地内核启动失败")}
        </Text>
        <Text class="font-mono text-xs text-foreground">{advice()}</Text>
        <If when={!engine.mismatch()}>
          <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 3 }}>
            {startupDetail(message())}
          </Text>
        </If>
      </If>
      <If when={engine.error()}>
        <Text class="font-mono text-xs text-foreground">{engine.error()}</Text>
      </If>
      <If
        when={busy()}
        else={
          <View class="flex-row flex-wrap gap-2">
            <If when={engine.canInstall()}>
              <Button onPress={install}>
                <Text class="font-mono text-xs text-foreground hover:underline">
                  {t("[I] Install compatible version", "[I] 安装兼容版本")}
                </Text>
              </Button>
            </If>
            <Button onPress={check}>
              <Text class="font-mono text-xs text-foreground hover:underline">
                {t("[R] Retry", "[R] 重试")}
              </Text>
            </Button>
            <If when={!engine.mismatch()}>
              <Button onPress={switchMode}>
                <Text class="font-mono text-xs text-foreground hover:underline">
                  {safe()
                    ? t("[S] Start normally", "[S] 正常启动")
                    : t("[S] Safe mode", "[S] 安全模式启动")}
                </Text>
              </Button>
            </If>
            <Button onPress={cancel}>
              <Text class="font-mono text-xs text-muted-foreground hover:underline">
                {t("[Esc] Cancel", "[Esc] 取消")}
              </Text>
            </Button>
          </View>
        }
      >
        <Text class="font-mono text-xs text-muted-foreground">
          {t("Preparing DSH…", "正在准备 DSH…")}
        </Text>
      </If>
    </View>
  );
}
