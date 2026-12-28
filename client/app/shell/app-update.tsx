import { viewport as windowSize } from "../../components/native/zoom";
import { openUrl, platform, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../components/native/dialog";
import { Checkbox, Progress } from "nsh/base";
import {
  backdrop,
  Badge,
  Button,
  Card,
  checkboxLook,
  CheckboxMark,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  Icon,
  IconTile,
  ghostOutdent,
  listRow,
  progressLook,
  RowLabel,
  Spinner,
} from "../../components/gallery-ui";
import { modalEscape } from "../../components/native/modal-escape";
import { DialogNotice, showAppNotice } from "../ui/notice-toast";
import { appUpdate, type UpdateState } from "./update-state";

export async function openProjectLink(url: string, zh: boolean) {
  try {
    if ((await openUrl(url)).opened) return;
  } catch {
    // The platform may reject the request before handing it to a browser.
  }
  showAppNotice(zh ? "无法打开链接" : "Could not open link", url);
}

type UpdateProps = { zh: boolean; update?: UpdateState };

export function UpdateAction(p: UpdateProps & { disabled?: boolean; settings?: boolean }) {
  const update = p.update ?? appUpdate;
  const { offer, progress, busy, ready, failure } = update;
  const t = (zh: string, en: string) => (p.zh ? zh : en);
  const label = () => {
    if (progress()) return progress()!.label;
    if (failure()) return t("重试", "Retry");
    if (ready()) return platform.os === "android" ? t("安装", "Install") : t("重新启动", "Restart");
    return t("更新", "Update");
  };
  if (p.settings)
    return (
      <Button
        testID="settings-app-update"
        icon={offer() ? "download" : "reload"}
        disabled={!update.loaded() || update.saving()}
        busy={busy()}
        label={offer() ? t("有新版本更新", "Update available") : t("检查更新", "Check for updates")}
        onPress={() => void update.check()}
      />
    );
  return (
    <If when={!!offer()}>
      <Button
        testID="app-update"
        size="small"
        variant={ready() ? "primary" : "secondary"}
        disabled={p.disabled || update.saving()}
        busy={busy()}
        icon={ready() ? "reload" : "download"}
        label={label()}
        accessibilityLabel={label() + " · v" + offer()?.version}
        onPress={() => void update.install()}
      />
    </If>
  );
}

export function AppUpdateDialog(p: UpdateProps) {
  const update = p.update ?? appUpdate;
  return (
    <If when={!!update.dialog() && !!update.offer()}>
      <UpdatePrompt zh={p.zh} update={update} />
    </If>
  );
}

function UpdatePrompt(p: { zh: boolean; update: UpdateState }) {
  const update = p.update;
  const found = update.offer()!;
  const { ready, progress, failure, busy, external } = update;
  const t = (zh: string, en: string) => (p.zh ? zh : en);
  const disableChecks = signal(false);
  const title = () => {
    if (progress()) return t("正在下载更新", "Downloading update");
    if (ready())
      return failure() ? t("安装失败", "Installation failed") : t("下载完成", "Download complete");
    if (failure())
      return external()
        ? t("无法打开下载页面", "Could not open download page")
        : t("下载失败", "Download failed");
    return t("发现新版本", "New version available");
  };
  const confirmLabel = () => {
    if (failure()) return t("重试", "Retry");
    if (ready()) return t("立即安装", "Install now");
    return external() ? t("前往下载", "Go to download") : t("更新", "Update");
  };
  const dismissLabel = () => {
    if (progress()) return t("取消", "Cancel");
    return ready() ? t("稍后安装", "Install later") : t("稍后", "Later");
  };
  function dismiss() {
    if (!progress() && busy()) return;
    update.close();
    if (disableChecks()) void update.configure({ automatic: false });
  }
  async function confirm() {
    if (disableChecks()) {
      disableChecks.set(false);
      await update.configure({ automatic: false });
      if (!update.dialog()) return;
    }
    await update.install();
  }
  modalEscape(() => true, dismiss);
  const wide = () => platform.desktop && windowSize().width >= 540;
  const notesHeight = () =>
    Math.max(96, Math.min(wide() ? 240 : 180, windowSize().height * (wide() ? 0.3 : 0.22)));
  const percent = () => progress()?.percent ?? 0;
  return (
    <Dialog
      open
      animation="fade"
      accessibilityLabel={title()}
      onOpenChange={({ open }) => {
        if (!open) dismiss();
      }}
      backdropStyle={backdrop()}
      style={{
        margin: "auto",
        width: platform.desktop ? 560 : 440,
        maxWidth: Math.max(0, windowSize().width - (windowSize().width < 480 ? 32 : 48)),
        maxHeight: "90%",
      }}
    >
      <View
        testID="app-update-dialog"
        style={{
          ...dialogCard(),
          padding: windowSize().width < 480 ? 18 : 24,
          gap: 16,
          maxHeight: "100%",
        }}
      >
        <Scroll
          smoothWheel
          bounces={false}
          style={{ flexShrink: 1, minHeight: 0 }}
          contentStyle={{ gap: 16 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <IconTile
              name={ready() ? "check-circle" : external() ? "external" : "download"}
              size={wide() ? 44 : 40}
              tint={colors.accent}
            />
            <View
              style={{
                flex: 1,
                flexDirection: wide() ? "row" : "column",
                alignItems: wide() ? "center" : "flex-start",
                gap: 4,
              }}
            >
              <View style={{ flexGrow: 1, gap: 6 }}>
                <Text style={dialogTitle()}>{title()}</Text>
                <View
                  style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}
                >
                  <Badge label={found.version} />
                  <If when={!!found.date}>
                    <Text style={dialogText()}>{found.date}</Text>
                  </If>
                </View>
              </View>
              <If when={!progress() && !ready() && !external()}>
                <View style={ghostOutdent(wide() ? "right" : "left")}>
                  <Button
                    testID="update-notes-link"
                    variant="ghost"
                    icon="external"
                    label={t("更新日志", "Changelog")}
                    onPress={() => void openProjectLink(update.releasePage(), p.zh)}
                  />
                </View>
              </If>
            </View>
          </View>
          <If when={!progress() && !ready() && !failure()}>
            <If when={!!found.notes?.trim()}>
              <Card>
                <Scroll
                  testID="app-update-notes"
                  smoothWheel
                  bounces={false}
                  fadingEdgeLength={16}
                  style={{ maxHeight: notesHeight() }}
                  contentStyle={{ paddingRight: 8 }}
                >
                  <Text style={{ ...dialogText(), color: colors.text }}>
                    {found.notes?.trim().replace(/^## /gm, "")}
                  </Text>
                </Scroll>
              </Card>
            </If>
            <If when={!external()}>
              <Card>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Icon name="download" size={20} tint={colors.text} />
                  <RowLabel label={t("下载源", "Source")} />
                  <Text style={dialogText()}>GitHub</Text>
                </View>
              </Card>
            </If>
            <If when={update.dialog() === "automatic"}>
              <Checkbox
                {...checkboxLook()}
                {...listRow({ first: true })}
                testID="update-disable-checks"
                checked={disableChecks()}
                indicator={<CheckboxMark mark={disableChecks() ? "check" : null} />}
                onChange={({ checked }) => disableChecks.set(checked)}
              >
                <RowLabel label={t("不再自动检查", "Don't check automatically")} />
              </Checkbox>
            </If>
          </If>
          <If when={!!progress()}>
            <If
              when={progress()?.percent !== undefined}
              else={<Spinner size={18} tint={colors.muted} />}
            >
              <Progress value={percent()} {...progressLook(percent)} />
            </If>
            <Text style={dialogText()}>{progress()?.label}</Text>
          </If>
          <If when={ready()}>
            <Text style={dialogText()}>
              {platform.desktop
                ? t("安装时应用将重新启动。", "The app will restart to install the update.")
                : t("将在系统安装程序中继续。", "Continue in the system installer.")}
            </Text>
          </If>
          <If when={!!failure()}>
            <Text style={{ ...dialogText(), color: colors.danger }}>{failure()}</Text>
          </If>
        </Scroll>
        <View
          style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }}
        >
          <Button
            testID="app-update-dismiss"
            size="large"
            variant="ghost"
            label={dismissLabel()}
            disabled={busy() && !progress()}
            onPress={dismiss}
          />
          <If when={!progress()}>
            <Button
              testID="app-update-confirm"
              size="large"
              icon={ready() ? "check" : external() ? "external" : "download"}
              label={confirmLabel()}
              busy={busy() || update.saving()}
              onPress={() => void confirm()}
            />
          </If>
        </View>
        <DialogNotice />
      </View>
    </Dialog>
  );
}
