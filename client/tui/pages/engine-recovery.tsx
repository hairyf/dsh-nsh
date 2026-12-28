import { keymap, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { engineRecovery } from "../../shared/engine-recovery";
import { localized } from "../utils/locale";

export function EngineRecovery(props: { store: DshStore }) {
  const { store } = props;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const retry = () => store.ensureRuntime(store.startupFailure()?.safeMode);
  const engine = engineRecovery(store, retry);
  const busy = () => store.starting() || engine.pending();
  const install = () => {
    if (!busy()) void engine.install();
  };
  const check = () => {
    if (!busy()) retry();
  };
  const cancel = () => {
    if (!busy()) store.startupFailure.set(null);
  };
  keymap.bind({ i: install, r: check, escape: cancel }, { when: "always" });
  return (
    <View testID="tui-engine-recovery" class="flex-1 bg-background justify-center px-2">
      <Text class="font-mono text-xs font-bold text-foreground">
        {t("Incompatible DSH version", "DSH 版本不兼容")}
      </Text>
      <Text class="font-mono text-xs text-foreground">{engine.advice()}</Text>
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
