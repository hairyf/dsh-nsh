import { cleanup, mount, platform, signal, Text, View } from "nsh";
import { compactWindow } from "../utils/geometry";
import type { DshStore } from "../../shared/app-store";
import type { SettingsSection } from "../features/sessions/settings-sidebar";
import { AboutPage } from "../pages/about";
import { AppUpdateDialog, UpdateAction } from "../shell/app-update";
import { createAppUpdate, watchUpdates } from "../shell/update-state";

mount(() => {
  const event = signal("");
  const section = signal<SettingsSection>("about");
  const store = { settings: () => ({ lang: "zh-CN" }) } as DshStore;
  let attempts = 0;
  const update = createAppUpdate({
    async checkForUpdate({ preview }) {
      return {
        version: preview ? "0.2.0-alpha.3" : "0.1.0",
        date: "2026-12-21",
        notes:
          "- 新增关于页面和应用更新提醒\n- 在设置中选择是否接收内部测试版\n- 优化移动端更新日志滚动体验\n- 支持下载中断后重试\n- 下载完成后可稍后安装\n- 修复窄窗口下的布局问题",
        url: "https://example.com/app",
        canInstall: platform.os !== "ios",
        shell: false,
      };
    },
    async downloadUpdate(report, options) {
      report?.({ received: 47, total: 100 });
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 800);
        options?.signal?.addEventListener("abort", () => resolve());
      });
      if (!options?.signal?.aborted && ++attempts === 1) throw Error("Offline");
    },
    async installAndRestart() {
      event.set("installed");
    },
    async openUrl(url) {
      event.set(url);
      return { opened: true };
    },
  });
  cleanup(
    watchUpdates(
      () => true,
      (message) => event.set(message),
      update,
      true,
    ),
  );
  return (
    <View style={{ flex: 1 }}>
      <If when={platform.desktop}>
        <View style={{ height: 44, justifyContent: "center", alignItems: "flex-end" }}>
          <UpdateAction zh update={update} />
        </View>
      </If>
      <AboutPage
        compact={compactWindow()}
        store={store}
        section={section}
        select={section.set}
        navigate={() => {}}
        back={() => section.set("about")}
        update={update}
      />
      <Text>{event()}</Text>
      <AppUpdateDialog zh update={update} />
    </View>
  );
});
