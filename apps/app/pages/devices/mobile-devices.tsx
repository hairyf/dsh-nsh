import { Clipboard, safeArea, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { alpha, colors, Icon, inputLook, Press, Spinner } from "../../../../components/gallery-ui/index";
import type { PairedComputer, RemoteHost } from "../../../../shared/domain-types";
import type { MobileConnection } from "../../utils/mobile-connection";
import { type PageProps, translator } from "../layout";
import { LocalInstall } from "../local-install";
import { RemoteAccountCard } from "../remote-account";
import { parsePairLink } from "./gateway";
import { Caption, DeviceDialog, DeviceGlyph, Heading, pane, Pill } from "./parts";
import { HostEditor, SshHostsCard } from "./ssh-hosts";

function parseDirectAddress(raw: string): { host: string; port: number } | null {
  const text = raw.trim();
  if (!text || /[\s\\]/u.test(text)) return null;
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      if (!url.hostname) return null;
      const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 4820;
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
      return { host: url.hostname, port };
    } catch {
      return null;
    }
  }
  const match = /^(?:\[([^\]]+)\]|([a-zA-Z0-9.-]+))(?::(\d{1,5}))?$/.exec(text);
  if (!match) return null;
  const host = match[1] ?? match[2];
  if (!host || host.includes("..")) return null;
  const port = match[3] ? Number(match[3]) : 4820;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

function PairedComputersCard(p: {
  computers: () => PairedComputer[];
  busy: () => boolean;
  zh: () => boolean;
  onConnect: (c: PairedComputer) => void;
  onDisconnect: () => void;
  onForget: (c: PairedComputer) => void;
}) {
  const t = (zh: string, en: string) => (p.zh() ? zh : en);
  return (
    <If when={p.computers().length > 0}>
      <View testID="mobile-paired-computers" style={{ ...pane(), padding: 18, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <DeviceGlyph name="laptop" size={18} tint={colors.text} />
          <Heading text={t("已配对的电脑", "Paired computers")} />
          <Pill text={String(p.computers().length)} />
        </View>
        <Each of={p.computers()} key={(c) => c.id}>
          {(c) => (
            <View
              testID={`paired-computer-${c().id}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 12,
                backgroundColor: alpha(colors.text, c().connected ? 0.06 : 0.03),
              }}
            >
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c().connected ? colors.text : colors.faint }} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{c().name}</Text>
                <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                  {c().connected ? t("已连接", "Connected") : (c().addresses[0] ?? t("离线", "Offline"))}
                </Text>
              </View>
              <If when={!!c().connected} else={
                <Press
                  disabled={p.busy()}
                  onPress={() => p.onConnect(c())}
                  style={{ height: 32, paddingHorizontal: 12, borderRadius: 8, backgroundColor: colors.text, alignItems: "center", justifyContent: "center" }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: colors.background }}>{t("连接", "Connect")}</Text>
                </Press>
              }>
                <Press
                  onPress={p.onDisconnect}
                  style={{ height: 32, paddingHorizontal: 12, borderRadius: 8, backgroundColor: alpha(colors.text, 0.08), alignItems: "center", justifyContent: "center" }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("断开", "Disconnect")}</Text>
                </Press>
              </If>
              <Press
                onPress={() => p.onForget(c())}
                accessibilityLabel={t("移除", "Remove")}
                style={{ width: 32, height: 32, borderRadius: 8, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="trash" size={15} tint={colors.muted} />
              </Press>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

export function MobileDevices(p: PageProps & { mobileConnection?: MobileConnection }) {
  const { store } = p;
  const t = translator(store);
  const zh = () => store.settings().lang === "zh-CN";
  const input = signal("");
  const error = signal("");
  const hint = signal("");
  const scanOpen = signal(false);
  const localInstallOpen = signal(false);
  const sshDialog = signal(false);
  const selected = signal<RemoteHost | undefined>(undefined);
  const busy = () => p.mobileConnection?.busy() ?? false;

  const editHost = (host?: RemoteHost) => {
    selected.set(host);
    sshDialog.set(true);
  };
  const closeSsh = () => {
    sshDialog.set(false);
    selected.set(undefined);
  };

  const pasteFromClipboard = async () => {
    error.set("");
    hint.set("");
    try {
      const text = (await Clipboard.readText()).trim();
      if (!text) {
        store.showNotice(t("剪贴板", "Clipboard"), t("剪贴板为空，请先在桌面端复制配对链接。", "Clipboard is empty. Copy a pairing link from desktop first."), "warning");
        return false;
      }
      input.set(text);
      return true;
    } catch {
      store.showNotice(t("剪贴板", "Clipboard"), t("无法读取剪贴板，请手动粘贴。", "Could not read clipboard. Paste manually."), "warning");
      return false;
    }
  };

  const showSessionIssue = (message: string) => {
    if (!/gateway\/(approval-required|sessions-unavailable|device-auth|desktop-|invalid-status|start-failed|missing-launch-token|session-login-failed)/.test(message)) return false;
    input.set("");
    store.refreshBootstrap();
    error.set("");
    hint.set(message.includes("approval-required")
      ? t("已配对。请在电脑「设备」中为这台手机点「授权会话」，然后在下方点「连接」。", "Paired. On your computer, open Devices and choose Allow sessions for this phone. Then tap Connect below.")
      : message.includes("sessions-unavailable")
      ? t("已配对。此桌面网关未提供会话访问，无需再次扫码。", "Paired. This desktop gateway does not offer session access. You don't need to pair again.")
      : t("已配对，但会话连接失败。请从下方已配对的电脑重试。", "Paired, but the session could not connect. Retry from Paired computers below."));
    return true;
  };

  const connect = async () => {
    const raw = input().trim();
    error.set("");
    hint.set("");
    if (!raw || busy()) return;

    if (parsePairLink(raw)) {
      if (!p.mobileConnection) return;
      const result = await p.mobileConnection.pairComputer(raw);
      if (result.ok) {
        store.showNotice(t("配对成功", "Paired"), t(`已连接到「${result.computer.name}」`, `Connected to “${result.computer.name}”`), "success");
        input.set("");
        p.navigate("chats");
      } else {
        if (showSessionIssue(result.error)) return;
        error.set(result.error);
        hint.set(t(
          "请确认手机与电脑在同一局域网（或已配置中继），且桌面端的配对链接尚未过期。",
          "Make sure this device can reach the desktop IP/port on LAN and that the pairing link has not expired.",
        ));
      }
      return;
    }

    const direct = parseDirectAddress(raw);
    if (direct) {
      const saved = store.call<RemoteHost>("remote/save", {
        name: direct.host,
        kind: "lan",
        address: direct.host,
        port: direct.port,
        username: null,
        fingerprint: null,
        hasDsh: true,
      });
      if (!saved) {
        error.set(t("保存主机地址失败，请重试。", "Could not save host address. Try again."));
        return;
      }
      store.refreshBootstrap();
      p.mobileConnection?.chooseRemote({ hostId: saved.id, label: saved.name });
      store.showNotice(t("已保存桌面端地址", "Desktop host saved"), `${direct.host}:${direct.port}`, "success");
      input.set("");
      return;
    }

    error.set(t(
      "请输入有效的配对链接（dshgo://pair?...）或主机地址（如 192.168.5.8:61868）",
      "Enter a valid pairing link (dshgo://pair?...) or host address (e.g. 192.168.5.8:61868)",
    ));
  };

  return <If when={!localInstallOpen()} else={
    <LocalInstall
      onStart={p.mobileConnection?.chooseLocal}
      onLeave={p.mobileConnection?.leaveLocalSetup}
      store={store}
      onBack={() => localInstallOpen.set(false)}
      onDone={() => {
        localInstallOpen.set(false);
        p.navigate("chats");
      }}
      onSwitchRemote={() => localInstallOpen.set(false)}
    />
  }>
    <Scroll
      testID="app-devices-page"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: colors.background }}
      contentStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: safeArea().bottom + 28, gap: 14 }}
    >
      <View style={{ gap: 4, paddingHorizontal: 2 }}>
        <Text style={{ fontSize: 26, lineHeight: 34, fontWeight: "600", letterSpacing: -0.4, color: colors.text }}>
          {t("连接电脑", "Connect to desktop")}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 19, color: colors.muted }}>
          {t("粘贴桌面端配对链接（dshgo://pair?...）建立加密直连，或使用 DSH Remote / SSH", "Paste a desktop pairing link (dshgo://pair?...) for an encrypted link, or use DSH Remote / SSH")}
        </Text>
      </View>

      <View testID="mobile-pair-card" style={{ ...pane(), padding: 18, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Icon name="link" size={18} tint={colors.text} />
          <Heading text={t("配对桌面端", "Pair with desktop")} />
        </View>
        <Caption text={t("从电脑的「设备」页复制配对链接，粘贴到下方。", "Paste the pairing link from Devices on your computer.")} />

        <Input
          testID="mobile-pair-input"
          value={input()}
          autoCorrect={false}
          autoCapitalize="none"
          placeholder={t("dshgo://pair?v=1&...", "dshgo://pair?v=1&...")}
          onChange={({ value }) => {
            input.set(value);
            error.set("");
            hint.set("");
          }}
          onSubmit={connect}
          {...inputLook({ style: { height: 42 } })}
        />

        <If when={!!error()}>
          <Caption error text={error()} />
        </If>
        <If when={!!hint()}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{hint()}</Text>
        </If>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 2 }}>
          <Press
            testID="mobile-pair-submit"
            disabled={!input().trim() || busy()}
            onPress={connect}
            accessibilityLabel={t("连接", "Connect")}
            style={{
              height: 40,
              paddingHorizontal: 18,
              borderRadius: 10,
              backgroundColor: colors.text,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              flexGrow: 1,
            }}
          >
            <If when={busy()} else={
              <Text style={{ fontSize: 14, fontWeight: "600", color: colors.background }}>
                {t("连接", "Connect")}
              </Text>
            }>
              <Spinner size={16} tint={colors.background} />
            </If>
          </Press>

          <Press
            testID="mobile-pair-paste"
            onPress={() => void pasteFromClipboard()}
            accessibilityLabel={t("粘贴", "Paste")}
            style={{
              height: 40,
              paddingHorizontal: 14,
              borderRadius: 10,
              backgroundColor: alpha(colors.text, 0.06),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <Icon name="copy" size={15} tint={colors.text} />
            <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{t("粘贴", "Paste")}</Text>
          </Press>

          <Press
            testID="mobile-pair-scan"
            onPress={() => scanOpen.set(true)}
            accessibilityLabel={t("扫码", "Scan QR")}
            style={{
              height: 40,
              paddingHorizontal: 14,
              borderRadius: 10,
              backgroundColor: alpha(colors.text, 0.06),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <Icon name="search" size={15} tint={colors.text} />
            <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{t("扫码", "Scan QR")}</Text>
          </Press>
        </View>
      </View>

      <PairedComputersCard
        computers={() => store.runtime().connected ? store.pairedComputers() : store.pairedComputers().map(c => ({ ...c, connected: false }))}
        busy={busy}
        zh={zh}
        onConnect={async (c) => {
          const res = await p.mobileConnection?.connectComputer(c.id);
          if (res?.ok) {
            store.showNotice(t("已连接", "Connected"), c.name, "success");
            p.navigate("chats");
          } else if (res && !res.ok) {
            if (!showSessionIssue(res.error)) error.set(res.error);
          }
        }}
        onDisconnect={() => {
          p.mobileConnection?.disconnectComputer();
          store.showNotice(t("已断开连接", "Disconnected"), t("已断开与桌面端的连接", "Disconnected from desktop"), "info");
        }}
        onForget={(c) => {
          p.mobileConnection?.forgetComputer(c.id);
        }}
      />

      <RemoteAccountCard store={store} />

      <SshHostsCard store={store} edit={editHost} />

      <View style={{ ...pane(), padding: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
            {t("或者在手机本地运行", "Or run locally on this device")}
          </Text>
          <Caption text={t("下载并安装本机运行时（约 750 MB）", "Download and install the local runtime (~750 MB)")} />
        </View>
        <Press
          testID="mobile-devices-switch-local"
          onPress={() => localInstallOpen.set(true)}
          accessibilityLabel={t("安装本机运行时", "Install local runtime")}
          style={{
            height: 36,
            paddingHorizontal: 14,
            borderRadius: 10,
            backgroundColor: alpha(colors.text, 0.06),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
            {t("本机运行", "Use local")}
          </Text>
        </Press>
      </View>

      <If when={scanOpen()}>
        <DeviceDialog title={t("扫码连接桌面端", "Scan desktop QR code")} close={() => scanOpen.set(false)}>
          <Caption text={t(
            "当前模拟器未接入实体摄像头扫码插件。请在桌面端「设备」页点击复制配对链接（dshgo://pair?v=1&...），然后点击下方按钮粘贴完成配对。",
            "Live camera scanning is not bundled in this emulator build. Copy the pairing link (dshgo://pair?v=1&...) from Devices on your desktop, then paste it below to pair.",
          )} />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
            <Press
              onPress={() => scanOpen.set(false)}
              style={{ height: 38, paddingHorizontal: 14, borderRadius: 10, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ fontSize: 14, color: colors.muted }}>{t("关闭", "Close")}</Text>
            </Press>
            <Press
              testID="mobile-scan-paste-btn"
              onPress={() => {
                void pasteFromClipboard().then((ok) => {
                  if (ok) scanOpen.set(false);
                });
              }}
              style={{ height: 38, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.text, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ fontSize: 14, fontWeight: "600", color: colors.background }}>
                {t("从剪贴板粘贴配对链接", "Paste from clipboard")}
              </Text>
            </Press>
          </View>
        </DeviceDialog>
      </If>

      <If when={sshDialog()}>
        <HostEditor store={store} initial={selected()} close={closeSsh} />
      </If>
    </Scroll>
  </If>;
}
