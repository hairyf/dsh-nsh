import { modalEscape } from "../../../../components/native/modal-escape";
import { safeArea, Text, View } from "nsh";
import { Sheet } from "nsh/base";
import { alpha, backdrop, colors, Icon, Press, sheetPanel, type IconName } from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import { DeviceGlyph } from "../../pages/devices/parts";
import type { AppPage } from "../../types/navigation";
import type { MobileConnection } from "../../utils/mobile-connection";
import type { Sidebar } from "./sidebar-state";

function SheetRow(props: {
  testID: string;
  icon?: IconName;
  laptop?: boolean;
  title: string;
  subtitle?: string;
  active?: boolean;
  connected?: boolean;
  onPress: () => void;
}) {
  return (
    <Press
      testID={props.testID}
      onPress={props.onPress}
      accessibilityLabel={props.title}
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
        <If when={!!props.laptop} else={<Icon name={props.icon ?? "mobile"} size={18} tint={colors.text} />}>
          <DeviceGlyph name="laptop" size={18} tint={colors.text} />
        </If>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ fontSize: 15, fontWeight: props.active ? "600" : "500", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
            {props.title}
          </Text>
          <If when={props.connected !== undefined}>
            <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: props.connected ? colors.text : colors.faint }} />
          </If>
        </View>
        <If when={!!props.subtitle}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: colors.muted, numberOfLines: 1 }}>{props.subtitle}</Text>
        </If>
      </View>
      <If when={!!props.active}>
        <Icon name="check" size={18} tint={colors.text} />
      </If>
    </Press>
  );
}

export function MobileHostBar(props: { sidebar: Sidebar; connection: MobileConnection; onOpenSheet: () => void }) {
  const { connection } = props;
  const zh = () => props.sidebar.store.settings().lang === "zh-CN";
  return (
    <View>
      <View style={{ height: 1, backgroundColor: colors.sidebarBorder, marginHorizontal: 18, marginBottom: 8 }} />
      <View style={{ paddingHorizontal: 10 }}>
        <Press
          testID="sidebar-host-card"
          onPress={props.onOpenSheet}
          accessibilityLabel={connection.activeTitle(zh())}
          hoverStyle={{ backgroundColor: colors.sidebarSelected }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 10,
            paddingVertical: 10,
            borderRadius: 10,
            backgroundColor: alpha(colors.text, 0.045),
          }}
        >
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: connection.activeConnected() ? colors.text : colors.faint,
            }}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>
              {connection.activeTitle(zh())}
            </Text>
            <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1 }}>
              {connection.activeSubtitle(zh())}
            </Text>
          </View>
          <Icon name="chevron-down" size={14} tint={colors.muted} />
        </Press>
      </View>
    </View>
  );
}

export function MobileHostSheet(props: {
  open: () => boolean;
  onClose: () => void;
  store: DshStore;
  connection: MobileConnection;
  onNavigate: (page: AppPage) => void;
}) {
  const { store, connection } = props;
  modalEscape(() => props.open(), () => props.onClose());
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const isLocal = () => connection.mode()?.kind === "local";
  const computers = () => store.pairedComputers();
  const remoteHosts = () => store.remoteHosts();

  const pickLocal = () => {
    props.onClose();
    connection.chooseLocal();
  };
  const pickComputer = async (id: string, name: string) => {
    props.onClose();
    const res = await connection.connectComputer(id);
    if (res.ok) store.showNotice(t("已连接", "Connected"), name, "success");
    else store.showNotice(name, res.error, "error");
  };
  const pickRemote = (host?: { hostId?: string; label?: string }) => {
    props.onClose();
    connection.chooseRemote(host);
    if (!host?.hostId) props.onNavigate("devices");
  };
  const manageDevices = () => {
    props.onClose();
    props.onNavigate("devices");
  };
  const reopen = () => {
    props.onClose();
    connection.reopenOnboarding();
  };

  return (
    <Sheet
      side="bottom"
      open={props.open()}
      onOpenChange={({ open }) => { if (!open) props.onClose(); }}
      backdropStyle={backdrop()}
      popupStyle={{
        ...sheetPanel("bottom"),
        backgroundColor: colors.surface,
        paddingHorizontal: 14,
        paddingTop: 18,
        paddingBottom: safeArea().bottom + 20,
      }}
    >
      <View testID="mobile-host-sheet" style={{ gap: 10 }}>
        <Text style={{ fontSize: 17, fontWeight: "600", color: colors.text, paddingHorizontal: 8, paddingBottom: 4 }}>
          {t("连接与运行时", "Connection & Runtime")}
        </Text>

        <View style={{ gap: 6 }}>
          <SheetRow
            testID="host-option-local"
            icon="mobile"
            title={t("本机运行时", "Local runtime")}
            subtitle={store.runtime().connected && isLocal() ? t("运行中", "Running") : store.starting() ? t("正在下载/启动…", "Installing / starting…") : t("在本机下载并运行 DSH", "Download and run DSH locally")}
            active={isLocal()}
            connected={isLocal() && store.runtime().connected}
            onPress={pickLocal}
          />

          <Each of={computers()} key={(c) => c.id}>
            {(c) => (
              <SheetRow
                testID={`host-option-computer-${c().id}`}
                laptop
                title={c().name}
                subtitle={c().connected ? t("已连接 · 加密直连", "Connected · Encrypted") : (c().addresses[0] ?? t("离线", "Offline"))}
                active={!isLocal() && connection.mode()?.kind === "remote" && (connection.mode() as { computerId?: string }).computerId === c().id}
                connected={!!c().connected}
                onPress={() => pickComputer(c().id, c().name)}
              />
            )}
          </Each>

          <If when={computers().length === 0 && remoteHosts().length === 0}>
            <SheetRow
              testID="host-option-remote"
              laptop
              title={t("连接桌面 / 远程主机", "Connect to desktop / remote")}
              subtitle={t("通过配对链接、局域网或 SSH 连接", "Connect via pairing link, LAN, or SSH")}
              active={!isLocal()}
              connected={false}
              onPress={() => pickRemote()}
            />
          </If>

          <Each of={remoteHosts()} key={(h) => h.id}>
            {(h) => (
              <SheetRow
                testID={`host-option-remote-${h().id}`}
                laptop
                title={h().name}
                subtitle={h().address}
                active={!isLocal() && connection.mode()?.kind === "remote" && (connection.mode() as { hostId?: string }).hostId === h().id}
                connected={h().connected}
                onPress={() => pickRemote({ hostId: h().id, label: h().name })}
              />
            )}
          </Each>
        </View>

        <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 4, marginHorizontal: 8 }} />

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
      </View>
    </Sheet>
  );
}
