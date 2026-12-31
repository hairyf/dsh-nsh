import { modalEscape } from "../../../components/native/modal-escape";
import { cleanup, effect, linkedSignal, safeArea, Scroll, signal, Text, View } from "nsh";
import { Sheet } from "nsh/base";
import {
  alpha,
  backdrop,
  colors,
  Icon,
  Press,
  sheetPanel,
  Spinner,
  type IconName,
} from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { DeviceGlyph } from "../../pages/devices/parts";
import type { AppPage } from "../../types/navigation";
import type { MobileConnection } from "../../utils/mobile-connection";
import { computerSubtitle, remoteAdvice, remoteIssue } from "../../utils/remote-issue";

function SheetRow(props: {
  testID: string;
  icon?: IconName;
  laptop?: boolean;
  title: string;
  subtitle?: string;
  active?: boolean;
  connected?: boolean;
  loading?: string;
  failure?: string;
  onPress: () => void;
}) {
  return (
    <Press
      testID={props.testID}
      onPress={props.onPress}
      disabled={!!props.loading}
      accessibilityLabel={props.loading ?? props.title}
      accessibilityState={{ selected: props.active }}
      hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
      style={{
        minHeight: 56,
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        backgroundColor: props.active ? alpha(colors.text, 0.06) : "transparent",
      }}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 10,
          backgroundColor: alpha(colors.text, 0.07),
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <If
          when={!!props.laptop}
          else={<Icon name={props.icon ?? "mobile"} size={18} tint={colors.text} />}
        >
          <DeviceGlyph name="laptop" size={18} tint={colors.text} />
        </If>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text
            style={{
              fontSize: 15,
              fontWeight: props.active ? "600" : "500",
              color: colors.text,
              numberOfLines: 1,
              flexShrink: 1,
            }}
          >
            {props.title}
          </Text>
          <If when={props.connected !== undefined}>
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 3.5,
                backgroundColor: props.connected ? colors.text : colors.faint,
              }}
            />
          </If>
        </View>
        <If when={!!props.subtitle || !!props.failure || !!props.loading}>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              color: props.failure ? colors.danger : colors.muted,
              numberOfLines: props.failure ? 3 : 1,
            }}
          >
            {props.loading || props.failure || props.subtitle}
          </Text>
        </If>
      </View>
      <If when={!!props.loading}>
        <Spinner size={18} tint={colors.text} />
      </If>
      <If when={!!props.active && !props.loading}>
        <Icon name="check" size={18} tint={colors.text} />
      </If>
    </Press>
  );
}

export function MobileHostSheet(props: {
  open: () => boolean;
  restore: () => string | boolean;
  onClose: () => void;
  store: DshStore;
  connection: MobileConnection;
  onNavigate: (page: AppPage) => void;
}) {
  const { store, connection } = props;
  const loading = signal("");
  const failure = signal<{ row: string; message: string; notice?: string } | null>(null);
  const installed = linkedSignal((): boolean | null => {
    props.open();
    return null;
  });
  let attempt = 0;
  function clearFailure() {
    const notice = failure()?.notice;
    if (notice && store.notice()?.id === notice) store.notice.set(null);
    failure.set(null);
  }
  function cancel() {
    attempt++;
    if (loading()) connection.cancelSwitch();
    loading.set("");
    clearFailure();
  }
  function close() {
    cancel();
    props.onClose();
  }
  cleanup(cancel);
  modalEscape(props.open, close);
  effect(() => {
    if (!props.open()) {
      queueMicrotask(() => {
        if (!props.open()) cancel();
      });
      return;
    }
    if (!connection.localAvailable) return;
    let active = true;
    void store
      .requestAsync<boolean>("mobile/installed")
      .then((value) => {
        if (active && typeof value === "boolean") installed.set(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  });
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const isLocal = () =>
    connection.mode()?.kind === "local" ||
    (!connection.mode() && !store.pairedComputers().some((c) => c.connected));
  const computers = () => store.pairedComputers();
  const remoteHosts = () => store.remoteHosts();
  const missing = () => connection.mode()?.kind === "remote" && !connection.activeComputer();
  effect(() => {
    const target = props.restore();
    if (typeof target !== "string") return;
    queueMicrotask(() => {
      if (props.restore() === target && !missing()) {
        void pick(connection.activeTitle(store.settings().lang === "zh-CN"), target, true);
      }
    });
  });

  const progress = (row: string) => (loading() === row ? t("加载中…", "Loading…") : undefined);
  const issue = (row: string) => (failure()?.row === row ? failure()?.message : undefined);
  async function pick(name: string, id?: string, restoring = false) {
    if (loading()) return;
    if (connection.activeConnected() && (id ? connection.activeComputer()?.id === id : isLocal())) {
      close();
      return;
    }
    const current = ++attempt;
    const row = id ?? "local";
    clearFailure();
    loading.set(row);
    try {
      const result = await connection.switchDevice(id);
      if (current !== attempt || result === "cancelled") return;
      close();
      if (result === "setup") {
        connection.localSetupOpen.set("sheet");
        props.onNavigate("devices");
      } else if (!restoring) store.showNotice(t("已连接", "Connected"), name, "success");
    } catch (error) {
      if (current !== attempt) return;
      const reason = String(error);
      const detail = reason.includes("timeout")
        ? t("连接超时，请重试。", "Connection timed out. Try again.")
        : reason.includes("mobile/unavailable")
          ? t("请更新客户端后再切换设备。", "Update the app to switch devices.")
          : id
            ? remoteAdvice(remoteIssue(reason), t)
            : t("本机运行环境启动失败，请重试。", "Could not start the local runtime. Try again.");
      store.showNotice(name, detail, "error");
      failure.set({
        row,
        message: t("点击重试 · ", "Tap to retry · ") + detail,
        notice: store.notice()?.id,
      });
    } finally {
      if (current === attempt) loading.set("");
    }
  }
  const manageDevices = () => {
    close();
    props.onNavigate("devices");
  };
  const reopen = () => {
    close();
    connection.reopenOnboarding("app");
  };

  return (
    <Sheet
      side="bottom"
      open={props.open()}
      onOpenChange={({ open }) => {
        if (!open) close();
      }}
      backdropStyle={backdrop()}
      popupStyle={{
        ...sheetPanel("bottom"),
        backgroundColor: colors.surface,
        paddingLeft: safeArea().left + 14,
        paddingRight: safeArea().right + 14,
        paddingTop: 18,
        paddingBottom: safeArea().bottom + 20,
      }}
    >
      <Scroll testID="mobile-host-sheet" style={{ flexShrink: 1 }} contentStyle={{ gap: 10 }}>
        <Text
          style={{
            fontSize: 17,
            fontWeight: "600",
            color: colors.text,
            paddingHorizontal: 8,
            paddingBottom: 4,
          }}
        >
          {t("连接与运行时", "Connection & Runtime")}
        </Text>

        <View style={{ gap: 6 }}>
          <If when={missing()}>
            <SheetRow
              testID="host-option-missing"
              laptop
              title={connection.activeTitle(store.settings().lang === "zh-CN")}
              failure={remoteAdvice("pairing", t)}
              onPress={manageDevices}
            />
          </If>
          <If when={connection.localAvailable}>
            <SheetRow
              testID="host-option-local"
              icon="mobile"
              title={t("本机运行时", "Local runtime")}
              subtitle={
                store.runtime().connected && isLocal()
                  ? t("运行中", "Running")
                  : store.starting()
                    ? t("正在准备运行环境…", "Preparing runtime…")
                    : installed() === true
                      ? t("已安装 · 点击启动", "Installed · Tap to start")
                      : installed() === false
                        ? t("未安装", "Not installed")
                        : t("查看本机运行要求", "Review local setup")
              }
              active={isLocal()}
              connected={isLocal() && store.runtime().connected}
              loading={progress("local")}
              failure={issue("local")}
              onPress={() => void pick(t("本机运行时", "Local runtime"))}
            />
          </If>

          <Each of={computers()} key={(c) => c.id}>
            {(c) => (
              <SheetRow
                testID={`host-option-computer-${c().id}`}
                laptop
                title={c().name}
                subtitle={computerSubtitle(c(), store.runtime().connected && !!c().connected, t)}
                active={
                  !isLocal() &&
                  connection.mode()?.kind === "remote" &&
                  (connection.mode() as { computerId?: string }).computerId === c().id
                }
                connected={store.runtime().connected && !!c().connected}
                loading={progress(c().id)}
                failure={issue(c().id)}
                onPress={() => void pick(c().name, c().id)}
              />
            )}
          </Each>

          <If when={computers().length === 0 && remoteHosts().length === 0}>
            <SheetRow
              testID="host-option-remote"
              laptop
              title={t("连接桌面 / 远程主机", "Connect to desktop / remote")}
              subtitle={t("扫描局域网、iroh 或隧道二维码", "Scan a LAN, iroh, or tunnel code")}
              active={!isLocal()}
              connected={false}
              onPress={manageDevices}
            />
          </If>

          <Each of={remoteHosts()} key={(h) => h.id}>
            {(h) => (
              <SheetRow
                testID={`host-option-remote-${h().id}`}
                laptop
                title={h().name}
                subtitle={t("管理主机地址", "Manage address") + " · " + h().address}
                active={
                  !isLocal() &&
                  connection.mode()?.kind === "remote" &&
                  (connection.mode() as { hostId?: string }).hostId === h().id
                }
                connected={h().connected}
                onPress={manageDevices}
              />
            )}
          </Each>
        </View>

        <View
          style={{
            height: 1,
            backgroundColor: colors.line,
            marginVertical: 4,
            marginHorizontal: 8,
          }}
        />

        <View style={{ gap: 6 }}>
          <SheetRow
            testID="host-manage-devices"
            icon="sliders"
            title={t("管理设备与配对", "Manage devices & pairing")}
            onPress={manageDevices}
          />
          <SheetRow
            testID="host-reopen-onboarding"
            icon="undo"
            title={t("重新打开初次引导", "Open setup guide again")}
            onPress={reopen}
          />
        </View>
      </Scroll>
    </Sheet>
  );
}
