import { engineRecovery } from "../../shared/engine-recovery";
import { DialogNotice } from "../ui/notice-toast";
import { DiagnosticDetail } from "./environment";
import { modalEscape } from "../../components/native/modal-escape";
import { Clipboard, effect, keymap, platform, safeArea, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../components/native/dialog";
import { BackHandler } from "nsh/mobile";
import { backdrop, Button, colors, dialogCard, dialogText, dialogTitle, Spinner } from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import type { DoctorReport } from "../../shared/domain-types";
import { titleBarHeight } from "../shell/chrome";
import type { MobileConnection } from "../utils/mobile-connection";
import { startupAdvice, startupDetail, startupProgress } from "../../shared/startup-detail";
import { Actions, Note, translator } from "./layout";

export function StartupRecovery(props: {store:DshStore; connection:MobileConnection}) {
  const {store, connection} = props;
  const t = translator(store);
  const details = signal(!platform.desktop);
  const checking = signal(false);
  const report = signal<DoctorReport | null>(null);
  const checkError = signal("");
  const copyLabel = signal("");
  const unreadable = () => !platform.desktop && !connection.mode() && !!connection.resumeFailure();
  const safe = () => !!store.startupFailure()?.safeMode;
  const message = () => connection.resumeFailure() || store.startupFailure()?.message || "";
  const engine = engineRecovery(store, () => start(safe()));
  const heading = () => {
    if (engine.installation()) return engine.installationTitle();
    if (store.starting()) return t("正在启动本地内核…", "Starting local runtime…");
    return engine.mismatch()
      ? t("DSH 版本不兼容", "Incompatible DSH version")
      : unreadable()
        ? t("无法读取设备记录", "Could not read the saved device")
        : safe()
          ? t("安全模式启动失败", "Safe mode failed to start")
          : t("本地内核启动失败", "Local runtime failed to start");
  };
  const advice = () => {
    if (store.starting()) {
      return startupProgress(store.progress(), t) || t("正在准备 DSH，请稍候。", "Preparing DSH. Please wait.");
    }
    return unreadable()
      ? t(
          "请重试读取上次使用的设备，或切换设备。",
          "Retry reading the last device or switch devices.",
        )
      : engine.advice() || startupAdvice(message(), t);
  };
  const retrying = () => store.starting() || connection.busy();
  const busy = () => retrying() || checking() || engine.pending();
  const leave = () => {
    if (busy()) return;
    if (!platform.desktop) connection.reopenOnboarding();
    store.startupFailure.set(null);
  };
  modalEscape(() => !details(), leave);
  const retry = (safeMode: boolean) => {
    if (!busy()) start(safeMode);
  };
  function start(safeMode: boolean) {
    copyLabel.set("");
    report.set(null);
    checkError.set("");
    if (unreadable()) void connection.retryReadDevice();
    else if (platform.desktop) store.ensureRuntime(safeMode);
    else connection.resumeLocal(safeMode);
  }
  const diagnose = async () => {
    if (busy()) return;
    checking.set(true);
    checkError.set("");
    report.set(null);
    try { report.set(await store.requestAsync<DoctorReport>("runtime/doctor")); }
    catch (err) { checkError.set(startupDetail(String(err))); }
    finally { checking.set(false); }
  };
  const copy = async () => {
    const text = heading() + "\n" + startupDetail(message());
    const result = await Clipboard.writeText(text).catch(() => "failed");
    copyLabel.set(result === "failed" ? t("复制失败", "Copy failed") : t("已复制", "Copied"));
  };
  effect(() => {
    if (!details()) return;
    if (platform.os === "android") return BackHandler.on("press", () => { leave(); return true; });
    if (platform.desktop) return keymap.bind({escape:leave}, {when:"always"});
  });
  function InstallSources() {
    return (
      <If when={platform.desktop && !!engine.installation()}>
        <View style={{ gap: 10 }}>
          <Note text={engine.source()} />
          <If when={store.starting() && engine.error()}>
            <Note error text={engine.error()} />
          </If>
          <Actions>
            <If when={engine.offer("npm")}>
              <Button
                testID="install-npm"
                variant="secondary"
                disabled={engine.pending() || checking()}
                label={t("换用 npm 官方源重试", "Retry with official npm")}
                onPress={() => void engine.switchSource("npm")}
              />
            </If>
            <If when={engine.offer("npmmirror")}>
              <Button
                testID="install-npmmirror"
                variant="secondary"
                disabled={engine.pending() || checking()}
                label={t("换用国内镜像重试", "Retry with npmmirror (China)")}
                onPress={() => void engine.switchSource("npmmirror")}
              />
            </If>
          </Actions>
        </View>
      </If>
    );
  }
  return (
    <View
      testID="app-root"
      style={{
        flex: 1,
        backgroundColor: colors.background,
        paddingTop: platform.desktop ? 0 : safeArea().top,
      }}
    >
      <If when={platform.desktop && details()}>
        <View
          testID="startup-title-drag"
          desktop={{ windowDrag: true }}
          style={{ height: titleBarHeight(), flexShrink: 0 }}
        />
      </If>
      <If
        when={details()}
        else={
          <Dialog
            open
            role="alertdialog"
            animation="fade"
            accessibilityLabel={heading()}
            backdropStyle={backdrop()}
            onOpenChange={({ open }) => {
              if (!open) leave();
            }}
            style={{ flex: 1 }}
          >
            {/* The dialog owns pointer hits across the window, including the title bar. */}
            <View
              testID="startup-title-drag"
              desktop={{ windowDrag: true }}
              style={{ position: "absolute", top: 0, left: 0, right: 0, height: titleBarHeight() }}
            />
            <View
              onPress={leave}
              style={{ position: "absolute", top: titleBarHeight(), left: 0, right: 0, bottom: 0 }}
            />
            <View testID="startup-alert" style={{ ...dialogCard(400), maxHeight: "90%" }}>
              <View class="flex-row items-center gap-2">
                <If when={store.starting()}><Spinner size={18} tint={colors.muted} /></If>
                <Text style={{ ...dialogTitle(), flex: 1 }}>{heading()}</Text>
              </View>
              <Text style={dialogText()}>{advice()}</Text>
              <InstallSources />
              <If when={!store.starting()}>
              <If when={engine.error()}>
                <Note text={engine.error()} error />
              </If>
              <View class="flex-row flex-wrap justify-end gap-2">
                <Button
                  variant="secondary"
                  disabled={busy()}
                  label={t("取消", "Cancel")}
                  onPress={leave}
                />
                <If
                  when={engine.mismatch()}
                  else={
                    <Button
                      disabled={busy()}
                      label={t("查看并处理", "Review and resolve")}
                      onPress={() => details.set(true)}
                    />
                  }
                >
                  <Button
                    variant="secondary"
                    disabled={busy()}
                    label={t("重试", "Retry")}
                    onPress={() => retry(safe())}
                  />
                  <If when={engine.canInstall()}>
                    <Button
                      testID="engine-install"
                      busy={engine.pending()}
                      disabled={busy()}
                      label={t("安装兼容版本", "Install compatible version")}
                      onPress={() => void engine.install()}
                    />
                  </If>
                </If>
              </View>
              </If>
            </View>
            <DialogNotice />
          </Dialog>
        }
      >
        <Scroll testID="startup-recovery" style={{ flex: 1 }}>
          <View
            style={{
              alignSelf: "center",
              width: "100%",
              maxWidth: 660,
              paddingHorizontal: 22,
              paddingTop: platform.desktop ? 64 : 32,
              paddingBottom: 40 + safeArea().bottom,
              gap: 20,
            }}
          >
            <View style={{ gap: 10 }}>
              <Note
                text={
                  !platform.desktop && !unreadable()
                    ? connection.activeTitle(store.settings().lang === "zh-CN")
                    : "DeepSeek Harness"
                }
              />
              <View class="flex-row items-center gap-2">
                <If when={store.starting()}><Spinner size={18} tint={colors.muted} /></If>
                <Text style={{ fontSize: 26, fontWeight: "600", color: colors.text, flex: 1 }}>
                  {heading()}
                </Text>
              </View>
              <Text style={{ fontSize: 15, lineHeight: 22, color: colors.muted }}>{advice()}</Text>
              <InstallSources />
            </View>
            <If when={!store.starting()}>
            <If when={!engine.mismatch()}>
              <View
                style={{ backgroundColor: colors.raised, borderRadius: 14, padding: 16, gap: 10 }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                    {t("错误详情", "Error details")}
                  </Text>
                  <Button
                    variant="ghost"
                    disabled={busy()}
                    label={copyLabel() || t("复制", "Copy")}
                    onPress={() => void copy()}
                  />
                </View>
                <Text
                  style={{ fontSize: 13, lineHeight: 20, color: colors.text, userSelect: "text" }}
                >
                  {startupDetail(message())}
                </Text>
              </View>
            </If>
            <If when={engine.error()}>
              <Note text={engine.error()} error />
            </If>
            <Actions>
              <If when={engine.canInstall()}>
                <Button
                  busy={engine.pending()}
                  disabled={busy()}
                  label={t("安装兼容版本", "Install compatible version")}
                  onPress={() => void engine.install()}
                />
              </If>
              <Button
                variant={engine.canInstall() ? "secondary" : "primary"}
                busy={retrying()}
                disabled={busy()}
                label={retrying() ? t("正在重试…", "Retrying…") : t("重试", "Retry")}
                onPress={() => retry(safe())}
              />
              <If when={!unreadable() && !engine.mismatch()}>
                <Button
                  variant="secondary"
                  disabled={busy()}
                  label={
                    safe()
                      ? t("正常启动", "Start normally")
                      : t("安全模式启动", "Start in safe mode")
                  }
                  onPress={() => retry(!safe())}
                />
                <Button
                  variant="secondary"
                  busy={checking()}
                  disabled={busy()}
                  label={t("运行诊断", "Run diagnostics")}
                  onPress={() => void diagnose()}
                />
              </If>
            </Actions>
            <If when={!unreadable() && !engine.mismatch()}>
              <Note
                text={t(
                  "安全模式使用独立的最小配置，不修改原配置。",
                  "Safe mode uses a separate minimal profile and leaves your usual profile unchanged.",
                )}
              />
            </If>
            <If when={!!checkError()}>
              <Note text={checkError()} error />
            </If>
            <Each of={report()?.checks ?? []} key={(item) => item.id}>
              {(item) => (
                <View style={{ gap: 5 }}>
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                    {(item().ok ? t("通过", "Pass") : t("需检查", "Check")) + " · " + item().label}
                  </Text>
                  <DiagnosticDetail
                    detail={startupDetail(item().detail)}
                    zh={store.settings().lang === "zh-CN"}
                  />
                  <If when={!item().ok && !!item().remediation}>
                    <Note text={startupDetail(item().remediation)} />
                  </If>
                </View>
              )}
            </Each>
            <Actions>
              <Button
                variant="ghost"
                disabled={busy()}
                label={
                  platform.desktop
                    ? t("暂时离线使用", "Continue offline")
                    : t("切换设备", "Switch device")
                }
                onPress={leave}
              />
            </Actions>
            </If>
          </View>
        </Scroll>
      </If>
    </View>
  );
}
