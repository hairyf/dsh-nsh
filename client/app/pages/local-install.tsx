import { engineRecovery } from "../../shared/engine-recovery";
import { viewport as windowSize } from "../../components/native/zoom";
import { computed, effect, keymap, platform, safeArea, Scroll, signal, Text, View } from "nsh";
import { BackHandler } from "nsh/mobile";
import { Button, colors, Meter } from "../../components/gallery-ui/index";
import { cancelModal, modalOpen } from "../../components/native/modal-escape";
import { SidebarDialog, type Prompt } from "../features/sessions/sidebar-dialog";
import type { DshStore } from "../../shared/app-store";
import { readLocalFootprint, type LocalFootprint } from "../../shared/local-footprint";
import { startupAdvice, startupDetail, startupPercent, startupProgress } from "../../shared/startup-detail";

function capacity(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
  if (bytes > 0 && bytes < 1024 ** 2) return "<1 MiB";
  return `${Math.floor(bytes / 1024 ** 2)} MiB`;
}

function Resource(p: { label: string; bytes?: number | null; unknown: string }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
    <Text style={{ flex: 1, color: colors.muted, fontSize: 14, lineHeight: 20 }}>{p.label}</Text>
    <Text style={{ color: colors.text, fontSize: 14, fontWeight: "600", lineHeight: 20, textAlign: "right" }}>
      {p.bytes == null ? p.unknown : capacity(p.bytes)}
    </Text>
  </View>;
}

export function LocalInstall(props: {
  store: DshStore;
  topInsetHandled?: boolean;
  onStart?: () => void;
  onUninstall?: () => Promise<boolean>;
  onLeave?: () => void;
  onBack: () => void;
  onDone: () => void;
  onSwitchRemote: () => void;
}) {
  const { store } = props;
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const attempted = signal(false);
  const removing = signal(false);
  const installed = signal(false);
  const checking = signal(!!props.onUninstall);
  const prompt = signal<Prompt | null>(null);
  const remote = () => store.pairedComputers().some(c => c.connected);
  const busy = computed(() => store.starting() || (!remote() && ["detecting", "downloading", "starting"].includes(store.runtime().phase)));
  const ready = () => !busy() && !remote() && store.runtime().connected;
  const error = () => store.startupFailure()?.message || store.runtime().lastError || "";
  const failed = () => attempted() && !busy() && !ready();
  const progress = () => store.progress();
  const launch = () => /could not launch dsh|android denied|dsh exited|dsh did not provide/i.test(error());
  const footprint = signal<LocalFootprint | null>(null);
  // Measure on entry and after setup settles, not on every progress event.
  effect(() => {
    if (busy() || removing()) return;
    let active = true;
    if (store.requestAsync && props.onUninstall) {
      void store
        .requestAsync<boolean>("mobile/installed")
        .then((value) => {
          if (active) installed.set(value === true);
        })
        .catch(() => {})
        .finally(() => {
          if (active) checking.set(false);
        });
    }
    void readLocalFootprint(store.backend).then(report => { if (active) footprint.set(report); });
    return () => { active = false; };
  });
  const unknown = () => footprint() ? t("未知", "Unknown") : "…";
  const spaceAdvice = () => {
    const f = footprint();
    if (f?.requiredStorageBytes == null || f.freeStorageBytes == null || f.freeStorageBytes >= f.requiredStorageBytes) return "";
    return t("如需完整重装，建议预留 ", "For a full reinstall, allow ") + capacity(f.requiredStorageBytes);
  };
  // File size alone says nothing about executability or connection state.
  const action = () => {
    if (checking()) return t("正在检查运行环境…", "Checking runtime…");
    if (busy()) return t("正在准备运行环境…", "Preparing runtime…");
    if (ready()) return t("继续", "Continue");
    if (failed()) return launch() ? t("重新启动", "Retry startup") : t("重试", "Retry");
    if (installed()) return t("启动运行环境", "Start runtime");
    return t("设置并启动", "Set up and start");
  };
  const start = () => {
    if (busy() || checking() || removing()) return;
    if (ready()) return props.onDone();
    attempted.set(true);
    if (props.onStart) props.onStart();
    else store.ensureRuntime(store.settings().safeMode);
  };
  const engine = engineRecovery(store, start);
  function confirmUninstall() {
    const uninstall = props.onUninstall;
    if (!uninstall || busy() || removing()) return;
    prompt.set({
      title: t("卸载本机运行环境？", "Uninstall the local runtime?"),
      description: t(
        "将停止本机运行环境并移除运行文件。配置、会话、配对和工作区都会保留。",
        "This stops the local runtime and removes its files. Settings, chats, pairings and workspaces are kept.",
      ),
      action: t("确认卸载", "Confirm uninstall"),
      onConfirm: async () => {
        removing.set(true);
        try {
          if (!(await uninstall())) {
            store.showNotice(
              t("卸载失败", "Uninstall failed"),
              t("请稍后重试。", "Try again later."),
              "error",
            );
            return false;
          }
          attempted.set(false);
          installed.set(false);
          footprint.set(null);
          store.showNotice(t("已卸载本机运行环境", "Local runtime uninstalled"), "", "success");
          return true;
        } finally {
          removing.set(false);
        }
      },
    });
  }
  const leave = (next: () => void) => {
    if (modalOpen()) return cancelModal();
    if (props.onLeave) props.onLeave();
    else if (store.starting() && !store.runtime().connected) store.stopRuntime();
    next();
  };
  keymap.bind("escape", () => leave(props.onBack), { when: "always" });
  effect(() => {
    if (platform.os === "android") return BackHandler.on("press", () => {
      leave(props.onBack);
      return true;
    });
  });

  return (
    <Scroll
      testID="mobile-local-install"
      style={{ flex: 1, backgroundColor: colors.background }}
      contentStyle={{
        paddingTop: (props.topInsetHandled ? 0 : safeArea().top) + 16,
        paddingBottom: safeArea().bottom + 16,
        paddingHorizontal: Math.max(
          windowSize().width < 360 ? 16 : 24,
          safeArea().left,
          safeArea().right,
        ),
      }}
    >
      <View style={{ width: "100%", maxWidth: 420, alignSelf: "center", gap: 16 }}>
        <View style={{ gap: 6 }}>
          <Text
            testID="local-install-title"
            style={{
              color: colors.text,
              fontSize: 24,
              lineHeight: 32,
              fontWeight: "700",
              textAlign: "left",
            }}
          >
            {t("在手机上运行", "Run on this phone")}
          </Text>
          <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
            {t(
              "无需连接电脑，在手机上运行 DeepSeek Harness。使用云端模型仍需联网。",
              "Run DeepSeek Harness without a computer. Cloud models still need an internet connection.",
            )}
          </Text>
        </View>
        <If when={!!props.onUninstall && !busy() && !checking()}>
          <Text
            testID="local-install-status"
            style={{ color: ready() ? colors.up : colors.muted, fontSize: 14, lineHeight: 20 }}
          >
            {ready()
              ? t("已安装 · 运行中", "Installed · Running")
              : installed()
                ? t("已安装 · 未启动", "Installed · Stopped")
                : t("未安装", "Not installed")}
          </Text>
        </If>
        <View
          testID="local-install-resources"
          style={{
            paddingVertical: 12,
            gap: 10,
            borderColor: colors.border,
            borderTopWidth: 1,
            borderBottomWidth: 1,
          }}
        >
          <Resource
            label={t("可用存储空间", "Free storage")}
            bytes={footprint()?.freeStorageBytes}
            unknown={unknown()}
          />
          <If when={footprint()?.unpackedBytes != null}>
            <Resource
              label={t("运行环境文件占用", "Runtime files")}
              bytes={footprint()?.unpackedBytes}
              unknown={unknown()}
            />
          </If>
          <Resource
            label={t("可用内存", "Available memory")}
            bytes={footprint()?.availableMemoryBytes}
            unknown={unknown()}
          />
          <Resource
            label={t("总内存", "Total memory")}
            bytes={footprint()?.totalMemoryBytes}
            unknown={unknown()}
          />
          <If when={!ready() && !!spaceAdvice()}>
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
              {spaceAdvice()}
            </Text>
          </If>
        </View>
        <If when={busy() && !!progress()}>
          <View testID="local-install-progress" style={{ gap: 8 }}>
            <If when={startupPercent(progress()) != null}>
              <Meter value={(progress()?.percent ?? 0) / 100} />
            </If>
            <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
              {startupProgress(progress(), t)}
            </Text>
          </View>
        </If>
        <If when={failed()}>
          <View testID="local-install-error" style={{ gap: 6 }}>
            <Text style={{ color: colors.danger, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>
              {launch()
                ? t("运行环境启动失败", "Runtime failed to start")
                : t("设置未完成", "Setup incomplete")}
            </Text>
            <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
              {remote()
                ? t("请先断开与电脑的连接，再重试。", "Disconnect from the computer and retry.")
                : engine.advice() || startupAdvice(error(), t)}
            </Text>
            <If when={engine.error()}>
              <Text style={{ color: colors.danger }}>{engine.error()}</Text>
            </If>
            <If when={!!error() && !engine.mismatch()}>
              <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
                {startupDetail(error())}
              </Text>
            </If>
          </View>
        </If>
        <If
          when={
            !checking() && !busy() && !failed() && !installed() && !(props.onUninstall && ready())
          }
        >
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
            {ready()
              ? t("本机运行环境已就绪。", "The local runtime is ready.")
              : t(
                  "首次启动会解压应用内的运行环境。启动后即可选择模型服务。",
                  "First launch unpacks the bundled runtime. Choose a model provider after startup.",
                )}
          </Text>
        </If>
        <View style={{ gap: 12 }}>
          <If when={failed() && !remote() && engine.canInstall()}>
            <Button
              size="large"
              busy={engine.pending()}
              label={t("安装兼容版本", "Install compatible version")}
              onPress={() => void engine.install()}
            />
          </If>
          <Button
            size="large"
            variant={failed() && engine.canInstall() ? "secondary" : "primary"}
            busy={busy() || checking()}
            disabled={engine.pending() || removing()}
            label={action()}
            onPress={start}
            testID={
              busy() || checking()
                ? "local-install-busy"
                : ready()
                  ? "local-install-done"
                  : failed()
                    ? "local-install-retry"
                    : "local-install-start"
            }
          />
          <If when={!!props.onUninstall && installed() && !busy()}>
            <Button
              size="large"
              variant="danger"
              testID="local-install-uninstall"
              disabled={engine.pending() || removing()}
              label={t("卸载运行环境", "Uninstall runtime")}
              onPress={confirmUninstall}
            />
          </If>
          <Button
            size="large"
            variant="secondary"
            testID="local-install-remote"
            onPress={() => leave(props.onSwitchRemote)}
            label={
              busy()
                ? t("取消并返回", "Cancel and go back")
                : t("返回连接电脑", "Back to computer setup")
            }
          />
        </View>
        <If when={prompt()}>
          {(value) => (
            <SidebarDialog prompt={value()} store={store} t={t} close={() => prompt.set(null)} />
          )}
        </If>
      </View>
    </Scroll>
  );
}
