import { cleanup, effect, platform, safeArea, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../components/native/dialog";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  Spinner,
} from "../../components/gallery-ui";
import { Markdown } from "../../components/longbridge/gallery-markdown";
import { modalEscape } from "../../components/native/modal-escape";
import type { DshStore } from "../../shared/app-store";
import type { PluginUpdate } from "../../shared/management";
import { DialogNotice, showAppNotice } from "../ui/notice-toast";
import { Note, translator } from "./layout";

export function PluginUpdateDialog(p: {
  store: DshStore;
  update: PluginUpdate;
  title: string;
  close: () => void;
}) {
  const m = p.store.management,
    t = translator(p.store);
  const update = p.update,
    current = m.installScope();
  const pending = () => m.pendingInstall()?.update?.name === update.name;
  const notes = signal<string | null>(null);
  const loadFailed = signal(false),
    error = signal("");
  const title = () => t(`更新 ${p.title}`, `Update ${p.title}`);
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });
  const available = () => {
    const live = m.pluginUpdates()[update.name];
    return (
      current() &&
      live?.version === update.version &&
      live.current === update.current &&
      live.engine === update.engine
    );
  };
  effect(() => {
    if (!available())
      queueMicrotask(() => {
        if (mounted && !available()) p.close();
      });
  });
  modalEscape(() => true, p.close);
  async function load() {
    loadFailed.set(false);
    try {
      const markdown = await m.pluginRelease(update);
      if (mounted && available()) notes.set(markdown.trim());
    } catch {
      if (mounted && available()) loadFailed.set(true);
    }
  }
  async function install() {
    if (!available() || m.pendingInstall() || m.busy(update.name)) return;
    error.set("");
    const ok = await m.updatePlugin(update);
    if (!current()) return;
    if (ok) {
      showAppNotice(
        m.updateRequiresRestart()
          ? t("插件已更新，重启 DSH 后生效", "Plugin updated. Restart DSH to apply changes.")
          : t("插件已更新", "Plugin updated"),
        update.name + "@" + update.version,
        "success",
      );
      if (mounted) p.close();
    } else {
      const message = m.installError() || t("更新失败，请重试。", "Update failed. Please retry.");
      if (mounted) error.set(message);
      else showAppNotice(t("插件更新失败", "Plugin update failed"), message, "error");
    }
  }
  void load();
  return (
    <Dialog
      open
      accessibilityLabel={title()}
      animation={platform.desktop ? "fade" : "slide"}
      onOpenChange={({ open }) => {
        if (!open) p.close();
      }}
      backdropStyle={platform.desktop ? backdrop() : undefined}
      style={
        platform.desktop
          ? { margin: "auto", width: 580, maxWidth: "94%", height: 500, maxHeight: "90%" }
          : { flex: 1, width: "100%" }
      }
    >
      <View
        testID="plugin-update-dialog"
        style={
          platform.desktop
            ? { ...dialogCard(), flex: 1, minHeight: 0 }
            : {
                flex: 1,
                gap: 14,
                backgroundColor: colors.background,
                paddingTop: safeArea().top + 16,
                paddingBottom: safeArea().bottom + 16,
                paddingLeft: safeArea().left + 16,
                paddingRight: safeArea().right + 16,
              }
        }
      >
        <View style={{ gap: 4 }}>
          <Text style={{ ...dialogTitle(), numberOfLines: 2 }}>{title()}</Text>
          <Text style={dialogText()}>{update.current + " → " + update.version}</Text>
        </View>
        <If
          when={loadFailed() || notes() !== null}
          else={
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8 }}>
              <Spinner size={18} tint={colors.muted} />
              <Note text={t("正在加载更新详情…", "Loading update details…")} />
            </View>
          }
        >
          <Scroll
            testID="plugin-release-notes"
            smoothWheel
            bounces={false}
            fadingEdgeLength={24}
            style={{ flex: 1, minHeight: 0 }}
            contentStyle={{ gap: 12, paddingRight: 8, paddingVertical: 4 }}
          >
            <If
              when={loadFailed()}
              else={
                <If
                  when={!!notes()}
                  else={
                    <Note text={t("此版本暂无更新说明。", "No release notes for this version.")} />
                  }
                >
                  <Markdown md={notes()!} id={update.name + "@" + update.version} />
                </If>
              }
            >
              <Note
                error
                text={t(
                  "无法加载此版本的更新说明。",
                  "Could not load release notes for this version.",
                )}
              />
              <View style={{ alignSelf: "flex-start" }}>
                <Button
                  testID="plugin-release-retry"
                  variant="secondary"
                  icon="reload"
                  label={t("重试", "Retry")}
                  onPress={() => void load()}
                />
              </View>
            </If>
          </Scroll>
        </If>
        <If when={pending() || !!error()}>
          <Text
            style={{
              ...dialogText(),
              numberOfLines: 2,
              color: pending() ? colors.muted : colors.danger,
            }}
          >
            {pending() ? m.installLine() : error()}
          </Text>
        </If>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button
            testID="plugin-update-close"
            variant="secondary"
            flex={platform.desktop ? undefined : 1}
            label={pending() ? t("关闭", "Close") : t("取消", "Cancel")}
            onPress={p.close}
          />
          <Button
            testID="plugin-update-run"
            flex={platform.desktop ? undefined : 1}
            busy={pending()}
            disabled={!pending() && (!!m.pendingInstall() || m.busy(update.name))}
            label={
              pending()
                ? t("更新中…", "Updating…")
                : error()
                  ? t("重试", "Retry")
                  : t("更新", "Update")
            }
            onPress={() => void install()}
          />
        </View>
        <DialogNotice />
      </View>
    </Dialog>
  );
}
