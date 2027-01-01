import { keymap, Text, View } from "nsh";
import { Button } from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import { engineRecovery } from "../../shared/engine-recovery";
import { startupAdvice, startupDetail, startupProgress } from "../../shared/startup-detail";
import { localized } from "../utils/locale";

export function EngineRecovery(props: { store: DshStore; onClose?: () => void }) {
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
    if (props.onClose) return props.onClose();
    if (!busy()) store.startupFailure.set(null);
  };
  const npm = () => void engine.switchSource("npm");
  const mirror = () => void engine.switchSource("npmmirror");
  keymap.bind(
    { i: install, r: check, s: switchMode, n: npm, m: mirror, escape: cancel },
    { when: "always", overFocused: true },
  );
  return (
    <View testID="tui-engine-recovery" class="flex-1 bg-background justify-center px-2">
      <If when={engine.installation()}>
        <Text class="font-mono text-xs font-bold text-foreground">
          {engine.installationTitle()}
        </Text>
        <Text class="font-mono text-xs text-foreground">{engine.source()}</Text>
        <View class="flex-row flex-wrap gap-2">
          <If when={!!props.onClose}>
            <Button variant="ghost" onPress={cancel} label={t("[Esc] Back", "[Esc] 返回")} />
          </If>
          <If when={engine.offer("npm")}>
            <Button
              variant="secondary"
              disabled={engine.pending()}
              onPress={npm}
              label={t("[N] Retry with official npm", "[N] 换用 npm 官方源重试")}
            />
          </If>
          <If when={engine.offer("npmmirror")}>
            <Button
              variant="secondary"
              disabled={engine.pending()}
              onPress={mirror}
              label={t("[M] Retry with npmmirror (China)", "[M] 换用国内镜像重试")}
            />
          </If>
        </View>
      </If>
      <If when={!store.starting()}>
        <If when={!engine.installation()}>
        <Text class="font-mono text-xs font-bold text-foreground">
          {engine.mismatch()
            ? t("Incompatible DSH version", "DSH 版本不兼容")
            : safe()
              ? t("Safe mode failed to start", "安全模式启动失败")
              : t("Local runtime failed to start", "本地内核启动失败")}
        </Text>
        </If>
        <Text class="font-mono text-xs text-foreground">{advice()}</Text>
        <If when={!engine.mismatch() && !engine.installation()}>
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
              <Button
                variant="primary"
                onPress={install}
                label={t("[I] Install compatible version", "[I] 安装兼容版本")}
              />
            </If>
            <Button variant="secondary" onPress={check} label={t("[R] Retry", "[R] 重试")} />
            <If when={!engine.mismatch()}>
              <Button
                variant="secondary"
                onPress={switchMode}
                label={
                  safe()
                    ? t("[S] Start normally", "[S] 正常启动")
                    : t("[S] Safe mode", "[S] 安全模式启动")
                }
              />
            </If>
            <Button variant="ghost" onPress={cancel} label={t("[Esc] Cancel", "[Esc] 取消")} />
          </View>
        }
      >
        <Text class="font-mono text-xs text-muted-foreground">
          {(store.starting() && startupProgress(store.progress(), (zh, en) => t(en, zh))) || t("Preparing DSH…", "正在准备 DSH…")}
        </Text>
      </If>
    </View>
  );
}
