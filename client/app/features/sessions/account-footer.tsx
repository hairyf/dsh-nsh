import { modalEscape } from "../../../components/native/modal-escape";
import { computed, Image, linkedSignal, platform, safeArea, Text, View } from "nsh";
import { Dialog, Menu } from "nsh/base";
import { backdrop, Button, colors, dialogCard, dialogText, dialogTitle, menuPopup } from "../../../components/gallery-ui/index";
import type { AppPage } from "../../types/navigation";
import { Action, feedback, Glyph, label, rowStyle, Separator, Tool } from "./controls";
import { RuntimeUpdate } from "./runtime-update";
import { createAccount } from "./account-state";
import type { Sidebar } from "./sidebar-state";

export function AccountFooter(props: { sidebar: Sidebar; activePage: () => AppPage }) {
  const { store, navigate, text, t, connected } = props.sidebar;
  const account = createAccount(props.sidebar);
  const avatar = computed(() => {
    const profile = account.profile();
    return account.signedIn() && profile?.status === "ready" ? profile.value.avatarUrl : null;
  });
  const loaded = linkedSignal((): boolean => { avatar(); return false; });
  return (
    <View class="flex-row items-center" style={{ paddingHorizontal: 10, paddingTop: 8, paddingBottom: (!platform.desktop ? safeArea().bottom : 0) + 8, gap: 4 }}>
      <View class="flex-1">
        <Menu placement="top" margin={8} offset={4} {...menuPopup({ side: "top" })} trigger={
          <View testID="app-account-menu" accessibilityLabel={account.title()} style={{ ...rowStyle(), height: account.signedIn() ? 44 : rowStyle().height }} {...feedback()}>
            <If when={account.signedIn()} else={<Glyph name="person" />}>
              <View style={{ width: 24, height: 24, borderRadius: 12, overflow: "hidden", backgroundColor: colors.sidebarSelected, alignItems: "center", justifyContent: "center" }}>
                <If when={!loaded()}><Text style={{ color: colors.text, fontSize: 13, fontWeight: "600" }}>{Array.from(account.title())[0]?.toUpperCase()}</Text></If>
                <Each of={avatar() ? [avatar()!] : []} key={url => url}>{url =>
                  <Image testID="account-avatar" src={url()} style={{ position: "absolute", width: 24, height: 24, objectFit: "cover" }}
                    onLoad={() => loaded.set(true)} onError={() => loaded.set(false)} />
                }</Each>
              </View>
            </If>
            <Text style={label()}>{account.title()}</Text>
          </View>
        }>
            <If when={account.signedIn()} else={
              <Action testID="account-sign-in" label={account.attempt() ? t("继续登录", "Continue sign-in") : t("登录 DeepSeek", "Sign in to DeepSeek")}
                onSelect={account.start} />
            }>
              <Action label={account.title()} disabled onSelect={() => {}} />
              <If when={account.profile()?.status === "failed"}>
                <Action label={t("资料暂不可用", "Profile unavailable")} disabled onSelect={() => {}} />
              </If>
              <Action testID="account-sign-out" label={t("退出登录", "Sign out")} onSelect={account.confirmLogout} danger />
            </If>
          <Separator />
          <Action testID="app-nav-settings" label={text("nav.settings")} onSelect={() => navigate("settings")} />
        </Menu>
      </View>
      <If when={platform.desktop}><RuntimeUpdate store={store} t={t} /></If>
      <Tool testID="app-nav-devices" name="monitor" selected={props.activePage() === "devices"}
        label={connected() > 0 ? `${text("nav.devices")} (${connected()})` : text("nav.devices")}
        onPress={() => navigate("devices")} />
      <AccountDialog store={store} t={t} account={account} />
    </View>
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
            <If when={account.error()}><Text style={{ ...dialogText(), color: colors.danger }}>{account.error()}</Text></If>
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
        </Dialog>
      </If>
  );
}
