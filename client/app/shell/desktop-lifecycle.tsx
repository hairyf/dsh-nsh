import { cleanup, computed, effect, platform, signal, Text, View } from "nsh";
import { Application, currentWindow, Tray } from "nsh/desktop";
import icon from "../../../assets/icon.png";
import { backdrop, Button, dialogCard, dialogText, dialogTitle } from "../../components/gallery-ui";
import { Dialog } from "../../components/native/dialog";
import { modalEscape } from "../../components/native/modal-escape";
import type { DshStore } from "../../shared/app-store";
import { general } from "../config/general";

export function DesktopLifecycle(p: { store: DshStore; create: () => void; canCreate: boolean }) {
  const { store } = p;
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const win = currentWindow();
  const asking = signal(false);
  const cancel = () => asking.set(false);
  const hide = () => { cancel(); win.hide(); };
  const restore = () => { win.show(); win.focus(); };
  const quit = () => Application.quit();
  modalEscape(asking, cancel);
  win.set({ closeOnPress: false });
  cleanup(win.on("closePress", () => {
    switch (general().close) {
      case "ask": asking.set(true); break;
      case "quit": quit(); break;
      case "minimize_to_tray": hide(); break;
    }
  }));
  cleanup(Application.on("reopen", restore));
  const visible = computed(() => !!win.state()?.visible && !win.state()?.minimized);
  effect(() => {
    Tray.set({
      icon,
      tooltip: "DeepSeek Harness NSH",
      onClick: platform.os === "macos" ? undefined : restore,
      menu: [
        { label: visible() ? t("隐藏主界面", "Hide window") : t("显示主界面", "Show window"), onSelect: visible() ? hide : restore },
        { label: t("新建会话", "New chat"), disabled: !p.canCreate, onSelect: () => { restore(); p.create(); } },
        { type: "separator" },
        { label: t("重启应用", "Restart"), onSelect: () => Application.restart() },
        { label: t("退出程序", "Quit"), onSelect: quit },
      ],
    });
  });
  cleanup(() => { Tray.set(null); win.set({ closeOnPress: true }); });

  const awake = computed(() => general().preventSleep && store.runtime().connected &&
    (store.transcript().running || store.sessions().some(row => row.state === "running")));
  effect(() => {
    if (!awake() || !store.backend.keepAwake) return;
    if (!store.backend.keepAwake(true)) {
      store.showNotice(t("保持电脑唤醒", "Keep the computer awake"),
        t("无法阻止系统休眠。", "Could not prevent sleep."), "warning");
      return;
    }
    return () => { store.backend.keepAwake?.(false); };
  });

  return <If when={asking()}>
    <Dialog open animation="fade" role="alertdialog" accessibilityLabel={t("关闭 DeepSeek Harness", "Close DeepSeek Harness")}
      onOpenChange={({ open }) => { if (!open) cancel(); }} backdropStyle={backdrop()}
      style={{ margin: "auto", width: 430, maxWidth: "90%", maxHeight: "90%" }}>
      <View style={dialogCard()}>
        <Text style={dialogTitle()}>{t("关闭 DeepSeek Harness", "Close DeepSeek Harness")}</Text>
        <Text style={dialogText()}>{t("退出程序将停止运行，最小化到托盘可在后台保持运行。", "Quit the app or minimize it to the tray to keep it running in the background.")}</Text>
        <View class="flex-row flex-wrap justify-end gap-2 pt-1">
          <Button variant="ghost" label={t("取消", "Cancel")} onPress={cancel} />
          <Button variant="secondary" label={t("退出程序", "Quit")} onPress={quit} />
          <Button label={t("最小化到托盘", "Minimize to tray")} onPress={hide} />
        </View>
      </View>
    </Dialog>
  </If>;
}
