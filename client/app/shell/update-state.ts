import { appInfo, openUrl, platform, signal, Storage } from "nsh";
import { checkForUpdate, downloadUpdate, installAndRestart, type AppUpdate } from "nsh/updater";
import { latestRelease, offlineBundle, releasesUrl } from "../../shared/app-releases";

const preferencesKey = "app.updates";
type Offer = AppUpdate & { date?: string };
type Preferences = { automatic: boolean; preview: boolean };

async function checkAppUpdate(options: {
  locale: string;
  preview: boolean;
}): Promise<Offer | null> {
  const release = await latestRelease(options.preview);
  if (!release) return null;
  const update = await checkForUpdate({
    locale: options.locale,
    url: releasesUrl + "/download/" + release.tag_name + "/latest.json",
  });
  if (!update) return null;
  if ("v" + update.version !== release.tag_name) throw Error("Release version mismatch");
  return { ...update, date: release.published_at?.slice(0, 10) };
}

// NSH keeps one pending archive per process. The preference belongs to this app, even on remote sessions.
export function createAppUpdate(
  api = { checkForUpdate: checkAppUpdate, downloadUpdate, installAndRestart, openUrl },
) {
  const offer = signal<Offer | null>(null);
  const busy = signal(false);
  const ready = signal(false);
  const progress = signal<{ label: string; percent?: number } | null>(null);
  const failure = signal("");
  const dialog = signal<"automatic" | "manual" | null>(null);
  const preferences = signal<Preferences>({ automatic: true, preview: false });
  const loaded = signal(false);
  const saving = signal(false);
  let download: AbortController | undefined;
  let notify: (message: string, error: boolean) => void = () => {};
  let chinese = () => false;
  const t = (zh: string, en: string) => (chinese() ? zh : en);
  const external = () => offlineBundle || !offer()?.canInstall;
  const releasePage = () => releasesUrl + "/tag/v" + offer()?.version;
  const report = (error: unknown) => (error instanceof Error ? error.message : String(error));

  function attach(zh: () => boolean, notice: typeof notify) {
    chinese = zh;
    notify = notice;
    return () => {
      notify = () => {};
      chinese = () => false;
    };
  }
  async function load() {
    try {
      const raw = await Storage.getItem(preferencesKey);
      if (raw) {
        const saved = JSON.parse(raw);
        preferences.set({ automatic: saved.automatic !== false, preview: saved.preview === true });
      }
    } catch {
      preferences.set({ automatic: false, preview: false });
      notify(t("无法读取更新设置", "Could not load update preferences"), true);
    } finally {
      loaded.set(true);
    }
  }
  async function configure(patch: Partial<Preferences>) {
    if (saving() || !loaded() || busy()) return;
    const next = { ...preferences(), ...patch };
    saving.set(true);
    try {
      await Storage.setItem(preferencesKey, JSON.stringify(next));
      preferences.set(next);
    } catch (error) {
      notify(report(error), true);
      return;
    } finally {
      saving.set(false);
    }
    if (patch.preview !== undefined) {
      offer.set(null);
      ready.set(false);
      failure.set("");
      await check("channel");
    } else if (!next.automatic) {
      notify(t("已关闭自动检查", "Automatic checks disabled"), false);
    }
  }
  async function check(reason: "manual" | "automatic" | "channel" = "manual") {
    const automatic = reason === "automatic";
    if (busy() || saving() || !loaded() || (automatic && (!preferences().automatic || offer())))
      return;
    if (offer()) {
      dialog.set("manual");
      return;
    }
    busy.set(true);
    try {
      const update = await api.checkForUpdate({
        locale: chinese() ? "zh-CN" : "en",
        preview: preferences().preview,
      });
      if (automatic && !preferences().automatic) return;
      offer.set(update);
      if (update) dialog.set(automatic ? "automatic" : "manual");
      else if (reason === "manual") notify(t("已是最新版本", "You're up to date"), false);
    } catch {
      if (!automatic)
        notify(
          t("检查更新失败，请稍后重试", "Could not check for updates. Try again later."),
          true,
        );
    } finally {
      busy.set(false);
    }
  }
  function close() {
    download?.abort();
    dialog.set(null);
    failure.set("");
  }
  async function install() {
    const found = offer();
    if (!found || busy() || saving()) return;
    busy.set(true);
    failure.set("");
    try {
      if (external()) {
        const result = await api.openUrl(platform.desktop ? releasePage() : found.url);
        if (!result.opened) throw Error(t("无法打开下载页面", "Could not open the download page"));
        close();
      } else if (ready()) {
        await api.installAndRestart();
        close();
      } else {
        const controller = new AbortController();
        download = controller;
        progress.set({ label: "0%", percent: 0 });
        await api.downloadUpdate(
          ({ received, total }) => {
            if (controller.signal.aborted) return;
            const percent = total ? Math.min(100, Math.floor((100 * received) / total)) : undefined;
            progress.set({
              percent,
              label:
                percent === undefined ? (received / 1048576).toFixed(1) + " MB" : percent + "%",
            });
          },
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) ready.set(true);
      }
    } catch (error) {
      if (download?.signal.aborted) return;
      if ((error as { code?: string }).code === "ERR_NSH_UPDATE_NOT_DOWNLOADED") ready.set(false);
      failure.set(report(error));
      if (!dialog()) notify(report(error), true);
    } finally {
      download = undefined;
      progress.set(null);
      busy.set(false);
    }
  }
  return {
    offer,
    ready,
    progress,
    busy,
    failure,
    dialog,
    preferences,
    loaded,
    saving,
    external,
    releasePage,
    configure,
    load,
    check,
    close,
    install,
    attach,
  };
}

export const appUpdate = createAppUpdate();
export type UpdateState = typeof appUpdate;

export function watchUpdates(
  zh: () => boolean,
  notice: Parameters<UpdateState["attach"]>[1],
  update = appUpdate,
  enabled = !appInfo().development,
) {
  const detach = update.attach(zh, notice);
  const loaded = update.load();
  let active = true;
  const automatic = async () => {
    await loaded;
    if (active) await update.check("automatic");
  };
  const startup = enabled ? setTimeout(automatic, 500) : undefined;
  const timer = enabled ? setInterval(automatic, 6 * 60 * 60 * 1000) : undefined;
  return () => {
    active = false;
    if (startup !== undefined) clearTimeout(startup);
    if (timer !== undefined) clearInterval(timer);
    detach();
  };
}
