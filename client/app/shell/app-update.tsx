import { latestRelease, offlineBundle, releasesUrl } from "../../shared/app-releases";
import { appInfo, openUrl, platform, signal, Text } from "nsh";
import { Button } from "nsh/base";
import { titleBar } from "nsh/desktop";
import { checkForUpdate, downloadUpdate, installAndRestart, type AppUpdate } from "nsh/updater";
import { alpha, colors, focusRing, Icon, Spinner, Tip } from "../../components/gallery-ui";

// NSH owns one pending download per process, even when the layout or device changes.
async function checkAppUpdate(options: { locale: string }) {
  if (!appInfo().version?.includes("-alpha.")) return checkForUpdate(options);
  const release = await latestRelease();
  if (!release) return null;
  return checkForUpdate({
    ...options,
    url: releasesUrl + "/download/" + release.tag_name + "/latest.json",
  });
}
export function createAppUpdate(
  api = { checkForUpdate: checkAppUpdate, downloadUpdate, installAndRestart, openUrl },
) {
  const offer = signal<AppUpdate | null>(null);
  const busy = signal(false);
  const ready = signal(false);
  const progress = signal("");
  const failed = signal(false);
  let notify: (message: string, error: boolean) => void = () => {};
  let chinese = () => false;
  function attach(zh: () => boolean, notice: typeof notify) {
    chinese = zh;
    notify = notice;
    return () => {
      notify = () => {};
      chinese = () => false;
    };
  }
  async function run(checkOnly = false, quiet = false) {
    if (busy() || (quiet && offer())) return;
    busy.set(true);
    failed.set(false);
    const zh = chinese();
    try {
      const found = offer();
      if (!found) {
        const update = await api.checkForUpdate({ locale: zh ? "zh-CN" : "en" });
        offer.set(update);
        if (!update && !quiet) notify(zh ? "已是最新版本" : "You're up to date", false);
        if (!update || quiet) return;
        if (checkOnly) notify(`v${update.version}\n${update.notes ?? ""}`, false);
        return;
      }
      if (checkOnly) {
        if (!quiet) notify(`v${found.version}\n${found.notes ?? ""}`, false);
        return;
      }
      if (!found.canInstall || offlineBundle) {
        // System-managed desktop installs need the installer, not the raw update archive.
        const result = await api.openUrl(
          platform.desktop ? `${releasesUrl}/tag/v${found.version}` : found.url,
        );
        if (!result.opened)
          throw Error(zh ? "无法打开下载页面" : "Could not open the download page");
      } else if (ready()) {
        await api.installAndRestart();
      } else {
        progress.set("0%");
        await api.downloadUpdate(({ received, total }) => {
          const label = total
            ? `${Math.min(100, Math.floor((100 * received) / total))}%`
            : `${(received / 1048576).toFixed(1)} MB`;
          progress.set(label);
        });
        ready.set(true);
      }
    } catch (error) {
      if ((error as { code?: string }).code === "ERR_NSH_UPDATE_NOT_DOWNLOADED") ready.set(false);
      if (!quiet) {
        failed.set(true);
        notify(error instanceof Error ? error.message : String(error), true);
      }
    } finally {
      progress.set("");
      busy.set(false);
    }
  }
  return { offer, ready, progress, busy, failed, run, attach };
}

export const appUpdate = createAppUpdate();

export function watchUpdates(zh: () => boolean, notice: Parameters<typeof appUpdate.attach>[1]) {
  const detach = appUpdate.attach(zh, notice);
  if (appInfo().development) return detach;
  const check = () => void appUpdate.run(true, true);
  check();
  const timer = setInterval(check, 6 * 60 * 60 * 1000);
  return () => {
    clearInterval(timer);
    detach();
  };
}

export function UpdateAction(p: {
  zh: boolean;
  disabled?: boolean;
  settings?: boolean;
  update?: typeof appUpdate;
}) {
  const update = p.update ?? appUpdate;
  const { offer, busy, progress, ready, failed } = update;
  const label = () => {
    if (progress()) return progress();
    if (busy()) return p.zh ? "请稍候" : "Please wait";
    if (failed()) return p.zh ? "重试" : "Retry";
    if (ready())
      return platform.os === "android"
        ? p.zh
          ? "安装"
          : "Install"
        : p.zh
          ? "重新启动"
          : "Restart";
    if (offer()) return p.zh ? "更新" : "Update";
    return p.zh ? "检查更新" : "Check for updates";
  };
  const tint = () => (ready() ? colors.onAccent : colors.accent);
  const hint = () => (offer() ? `${label()} · v${offer()?.version}` : label());
  return (
    <If when={!!offer() || !!p.settings}>
      <Button
        testID={p.settings ? "settings-app-update" : "app-update"}
        disabled={busy() || p.disabled}
        accessibilityLabel={hint()}
        onPress={() => void update.run(!offer())}
        focusVisibleStyle={focusRing()}
        tooltip={platform.desktop ? <Tip label={hint()} placement="bottom" /> : undefined}
        hoverStyle={{ backgroundColor: ready() ? colors.accentFill : alpha(colors.accent, 0.22) }}
        style={{
          ...(p.settings ? {} : { position: "absolute" as const, right: titleBar().right + 10 }),
          height: platform.desktop ? 22 : 44,
          borderRadius: platform.desktop ? 6 : 12,
          paddingHorizontal: platform.desktop ? 7 : 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          backgroundColor: ready() ? colors.accentFill : alpha(colors.accent, 0.13),
        }}
      >
        <If
          when={busy()}
          else={<Icon name={ready() ? "reload" : "download"} size={14} tint={tint()} />}
        >
          <Spinner size={13} tint={tint()} />
        </If>
        <Text
          style={{
            fontSize: platform.desktop ? 12 : 14,
            fontWeight: "600",
            color: tint(),
            numberOfLines: 1,
          }}
        >
          {label()}
        </Text>
      </Button>
    </If>
  );
}
