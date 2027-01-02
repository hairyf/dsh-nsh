import { Slot } from "../../../inject/slots";
import { startupProgress } from "../../../shared/startup-detail";
import { DialogNotice } from "../../ui/notice-toast";
import { modalEscape } from "../../../components/native/modal-escape";
import { platform, signal, Text, View } from "nsh";
import { Button as BaseButton, Menu } from "nsh/base";
import type { SidebarPluginItem } from "../../../inject/app-types";
import { RuntimeUpdate } from "./runtime-update";
import { SidebarItem } from "./sidebar-item";
import { Dialog } from "../../../components/native/dialog";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  menuPopup,
  Press,
  Tip,
} from "../../../components/gallery-ui/index";
import type { AppPage } from "../../types/navigation";
import type { MobileConnection } from "../../utils/mobile-connection";
import { Action, feedback, Glyph, rowStyle, Tool } from "./controls";
import type { createAccount } from "./account-state";
import type { Sidebar } from "./sidebar-state";

export function AccountFooter(props: {
  sidebar: Pick<Sidebar, "store" | "navigate" | "text" | "t">;
  rail?: boolean;
  disabled?: boolean;
  items?: () => SidebarPluginItem[];
  computerName: () => string;
  activePage: () => AppPage;
  mobileConnection?: MobileConnection;
  onOpenHostSheet?: () => void;
}) {
  const { store, navigate, text, t } = props.sidebar;
  const plugins = () => props.items?.() ?? [];
  function MorePlugins() {
    const active = () => plugins().some(item => item.page === props.activePage());
    const label = () => t("更多插件", "More plugins");
    const placement = props.rail ? "right" : "top";
    return (
      <Menu placement={placement} align="end" margin={8} offset={4} {...menuPopup({ side: placement })} trigger={
        <If when={props.rail} else={
          <Tool testID="app-nav-more" name="ellipsis" label={label()} selected={active()} disabled={props.disabled} />
        }>
          <SidebarItem rail testID="app-nav-more" icon="ellipsis" label={label()} selected={active()} disabled={props.disabled} />
        </If>
      }>
        <Each of={plugins()} key={item => item.id}>{item =>
          <Action testID={`app-nav-plugin-${item().id}`} label={item().label} checked={props.activePage() === item().page}
            onSelect={() => navigate(item().page)} />
        }</Each>
      </Menu>
    );
  }
  function Shortcut(
    p: Pick<SidebarPluginItem, "icon" | "label" | "renderIcon"> & { testID: string; page: AppPage },
  ) {
    const selected = () => props.activePage() === p.page;
    const press = () => navigate(p.page);
    return (
      <If
        when={props.rail}
        else={
          <Tool
            disabled={props.disabled}
            testID={p.testID}
            name={p.icon}
            renderIcon={p.renderIcon}
            label={p.label}
            selected={selected()}
            onPress={press}
          />
        }
      >
        <SidebarItem
          disabled={props.disabled}
          rail
          testID={p.testID}
          icon={p.icon}
          renderIcon={p.renderIcon}
          label={p.label}
          selected={selected()}
          press={press}
        />
      </If>
    );
  }
  function Actions() {
    return (
      <>
        <If when={!!props.items}>
          {/* Schedules always takes one of the two direct shortcut slots. */}
          <If
            when={plugins().length > 1}
            else={
              <Each of={plugins()} key={(item) => item.id}>
                {(item) => (
                  <Shortcut
                    testID={`app-nav-plugin-${item().id}`}
                    page={item().page}
                    icon={item().icon}
                    renderIcon={item().renderIcon}
                    label={item().label}
                  />
                )}
              </Each>
            }
          >
            <MorePlugins />
          </If>
          <Shortcut
            testID="app-nav-schedules"
            page="schedules"
            icon="clock"
            label={text("nav.schedules")}
          />
        </If>
        <Slot name="settings.launcher" store={store} owner={{ navigate }} />
        <Slot name="settings.launcher.notifications" store={store} owner={{ navigate }} />
        <Slot name="settings.trigger" store={store} owner={{ navigate }}>
          <Slot name="sidebar.settings" store={store} owner={{ navigate }}>
            <Shortcut
              testID="app-nav-settings"
              page="settings"
              icon="sliders"
              label={text("nav.settings")}
            />
          </Slot>
        </Slot>
      </>
    );
  }
  const mobile = platform.desktop ? undefined : props.mobileConnection;
  const title = () =>
    mobile?.mode()
      ? mobile.activeTitle(store.settings().lang === "zh-CN")
      : platform.desktop
        ? props.computerName() || t("这台电脑", "This computer")
        : t("这台手机", "This phone");
  const status = () =>
    mobile?.busy()
      ? t("正在连接…", "Connecting…")
      : store.starting()
        ? startupProgress(store.progress?.(), t, store.runtime().phase) ||
          t("正在启动…", "Starting…")
        : store.runtime().connected
          ? t("已连接", "Connected")
          : t("未连接", "Disconnected");
  // Give the device name priority when plugin shortcuts fill a narrow sidebar.
  const deviceWidth = signal(0);
  const statusColor = () =>
    store.starting() ? colors.warn : store.runtime().connected ? colors.up : colors.muted;
  const selected = () => props.activePage() === "devices";
  const deviceLabel = () => text("nav.devices") + ", " + title() + ", " + status();
  return (
    <If
      when={!props.rail}
      else={
        <View style={{ alignItems: "center", gap: 4, paddingBottom: 8 }}>
          <Shortcut testID="app-nav-devices" page="devices" icon="system" label={deviceLabel()} />
          <Actions />
        </View>
      }
    >
      <View
        class="flex-row items-center"
        style={{ flexShrink: 0, paddingHorizontal: 10, paddingVertical: 8, gap: 4 }}
      >
        {platform.desktop ? (
          <BaseButton
            testID="app-nav-devices"
            accessibilityLabel={deviceLabel()}
            selected={selected()}
            disabled={props.disabled}
            tooltip={<Tip label={deviceLabel()} placement="top" />}
            onPress={() => navigate("devices")}
            onLayout={({ bounds }) => deviceWidth.set(bounds.size.width)}
            style={{ ...rowStyle(selected()), flex: 1, minWidth: 0, gap: 8, paddingHorizontal: 9 }}
            {...feedback(selected())}
          >
            <View style={{ flexShrink: 0 }}>
              <Glyph name="monitor" size={16} />
              <View
                style={{
                  position: "absolute",
                  right: -2,
                  bottom: -1,
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  borderWidth: 1,
                  borderColor: colors.sidebar,
                  backgroundColor: statusColor(),
                }}
              />
            </View>
            <Text
              style={{
                color: colors.text,
                fontSize: 13,
                fontWeight: "500",
                flexShrink: 1,
                minWidth: 0,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {title()}
            </Text>
            <If when={deviceWidth() >= 150}>
              <Text
                style={{
                  color: colors.muted,
                  fontSize: 12,
                  maxWidth: "48%",
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {status()}
              </Text>
            </If>
          </BaseButton>
        ) : (
          <Press
            disabled={props.disabled}
            testID="app-nav-devices"
            accessibilityLabel={deviceLabel()}
            accessibilityState={{ selected: selected(), disabled: props.disabled }}
            style={{ ...rowStyle(selected()), flex: 1, minWidth: 0, height: 48, gap: 10 }}
            {...feedback(selected())}
            onPress={() =>
              mobile && props.onOpenHostSheet ? props.onOpenHostSheet() : navigate("devices")
            }
          >
            <Glyph
              name={mobile && mobile.mode()?.kind !== "remote" ? "mobile" : "monitor"}
              size={19}
            />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text
                style={{
                  color: colors.text,
                  fontSize: 14,
                  fontWeight: "600",
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {title()}
              </Text>
              <Text style={{ color: colors.muted, fontSize: 12, numberOfLines: 1 }}>
                {status()}
              </Text>
            </View>
          </Press>
        )}
        <If when={platform.desktop && !props.disabled}>
          <RuntimeUpdate store={store} t={t} />
        </If>
        <Actions />
      </View>
    </If>
  );
}

export function AccountDialog(props: Pick<Sidebar, "store" | "t"> & { account: ReturnType<typeof createAccount> }) {
  const { store, t, account } = props;
  const logout = () => account.dialog() === "logout";
  const loginText = () => {
    if (!account.host()) return store.starting() ? t("正在连接本机 DSH…", "Connecting to local DSH…")
      : t("本机 DSH 尚未连接。", "Local DSH is not connected.");
    if (account.problem() === "unsupported") return t("当前 DSH 不支持官方账户登录。", "This DSH version does not support account sign-in.");
    if (account.problem()) return t("与账户服务的连接已断开，正在重连。", "Reconnecting to the account service.");
    switch (account.attempt()?.phase) {
      case "initializing": return t("正在准备登录…", "Preparing sign-in…");
      case "waiting-browser": return account.link()
        ? t("请在浏览器中完成授权，然后返回这里。", "Complete authorization in your browser, then return here.")
        : t("授权链接已失效或不可用，请取消后重试。", "Authorization link unavailable or expired. Cancel and retry.");
      case "committing": case "exchanging": return t("正在完成登录…", "Finishing sign-in…");
      default: return "";
    }
  };
  const logoutText = () => account.tasks() === true
    ? t("仍有任务使用此账户，退出可能中断任务。只移除本机登录，不影响 API 密钥。", "Tasks are still using this account. Signing out may interrupt them. API keys are unaffected.")
    : account.tasks() === null
      ? t("无法确认是否有任务正在运行。退出将移除本机登录，不影响 API 密钥。", "Could not check running tasks. Signing out removes the local login but not API keys.")
      : t("退出本机的 DeepSeek 账户？已设置的 API 密钥不会被删除。", "Sign out of DeepSeek on this device? Configured API keys will not be removed.");
  const close = () => { if (logout()) account.dialog.set(null); else account.cancel(); };
  modalEscape(() => !!account.dialog(), close);
  const title = () => logout() ? t("退出登录", "Sign out") : t("登录 DeepSeek", "Sign in to DeepSeek");

  return (
      <If when={account.dialog()}>
        <Dialog open role={logout() ? "alertdialog" : "dialog"} animation="fade" accessibilityLabel={title()} backdropStyle={backdrop()}
          onOpenChange={({ open }) => { if (!open) close(); }} style={{ margin: "auto", width: 400, maxWidth: "92%" }}>
          <View testID="account-dialog" style={dialogCard()}>
            <Text style={dialogTitle()}>{title()}</Text>
            <Text style={dialogText()}>{logout() ? logoutText() : loginText()}</Text>
            <If when={!logout() && account.link()}>
              <View class="flex-row flex-wrap gap-2">
                <Button label={t("打开授权页面", "Open authorization page")} onPress={() => void account.browser()} />
                <Button label={t("复制链接", "Copy link")} variant="secondary" onPress={() => void account.browser(true)} />
              </View>
              <If when={account.hint()}><Text style={dialogText()}>{account.hint()}</Text></If>
            </If>
            <View class="flex-row flex-wrap justify-end gap-2 pt-1">
              <Button variant="secondary" label={t("取消", "Cancel")} onPress={close} />
              <If when={logout()} else={
                <If when={account.attempt() || account.problem()} else={
                  <Button disabled={store.starting()} label={t("重试", "Retry")} onPress={account.start} />
                }>
                  <Button variant="secondary" label={t("刷新状态", "Refresh status")} onPress={account.refresh} />
                </If>
              }>
                <Button variant="danger" label={t("确认退出", "Confirm sign-out")} onPress={account.logout} />
              </If>
            </View>
          </View>
          <DialogNotice />
        </Dialog>
      </If>
  );
}
