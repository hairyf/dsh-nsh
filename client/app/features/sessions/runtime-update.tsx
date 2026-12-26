import { DialogNotice } from "../../ui/notice-toast";
import { actionError } from "../../ui/action-error";
import { effect, signal, Text, View } from "nsh";
import { Button as BaseButton, Dialog, Progress } from "nsh/base";
import { alpha, backdrop, Button, colors, dialogCard, dialogText, dialogTitle, progressLook, Spinner } from "../../../components/gallery-ui/index";
import { modalEscape } from "../../../components/native/modal-escape";
import type { DshStore } from "../../../shared/app-store";
import type { RpcResult } from "../../../shared/domain-types";
import { feedback } from "./controls";

type Store = Pick<DshStore, "requestAsync" | "runtime">;
type ProgressInfo = RpcResult<"runtime/updateProgress">;

// The operation belongs to the store, but polling belongs to the visible sidebar.
const updates = new WeakMap<Store, ReturnType<typeof createUpdate>>();
function createUpdate(store: Store) {
  const offer = signal<RpcResult<"runtime/updateCheck">>(null);
  const applying = signal(false);
  const progress = signal<ProgressInfo>({ stage: "metadata", percent: 0 });
  const error = signal("");
  const done = signal(false);
  let checkedPid: number | null = null;
  function checkWhenReady() {
    const { connected, dshPid, dshVersion } = store.runtime();
    if (!connected || !dshPid || !dshVersion || applying() || done() || error() || checkedPid === dshPid) return;
    checkedPid = dshPid;
    void store.requestAsync<RpcResult<"runtime/updateCheck">>("runtime/updateCheck", {}).then(result => {
      if (checkedPid === dshPid && store.runtime().dshPid === dshPid) offer.set(result);
    }).catch(() => {
      // Background discovery is silent when offline.
      if (checkedPid === dshPid) offer.set(null);
    });
  }
  async function apply() {
    const versions = offer();
    if (!versions || applying() || done()) return;
    error.set("");
    progress.set({ stage: "metadata", percent: 0 });
    applying.set(true);
    try {
      // Let app-store observe the PID change and refresh sessions.
      await store.requestAsync<RpcResult<"runtime/updateApply">>("runtime/updateApply", {
        current: versions.current, latest: versions.latest,
      });
      done.set(true);
    } catch (e) { error.set(e instanceof Error ? e.message : String(e)); }
    finally { applying.set(false); }
  }
  return { offer, applying, progress, error, done, checkWhenReady, apply };
}

export function RuntimeUpdate(props: { store: Store; t: (zh: string, en: string) => string }) {
  const { store, t } = props;
  const update = updates.get(store) ?? createUpdate(store);
  updates.set(store, update);
  effect(update.checkWhenReady);
  const { offer, applying, progress, error, done } = update;
  const open = signal(false);
  const close = () => {
    open.set(false);
    if (done()) offer.set(null);
  };
  modalEscape(open, close);
  effect(() => {
    if (!applying()) return;
    let stopped = false;
    let timer = setTimeout(poll, 350);
    async function poll() {
      try {
        const info = await store.requestAsync<ProgressInfo>("runtime/updateProgress", {});
        if (!stopped) progress.set(info);
      } catch { /* Only apply decides success or failure, even during a restart. */ }
      if (!stopped) timer = setTimeout(poll, 350);
    }
    return () => { stopped = true; clearTimeout(timer); };
  });
  const percent = () => Math.min(100, Math.max(0, Math.round(progress().percent)));
  const stage = () => {
    switch (progress().stage) {
      case "metadata": return t("正在获取版本信息", "Fetching release details");
      case "download": return t("正在下载并安装到独立目录", "Downloading and installing in an isolated folder");
      case "verify": return t("正在校验", "Verifying download");
      case "stop": return t("正在停止本机 DSH", "Stopping local DSH");
      case "restart": return t("正在重启本机 DSH", "Restarting local DSH");
      case "rollback": return t("正在回滚", "Rolling back");
      case "done": return t("正在完成更新", "Finishing update");
      default: return t("正在更新", "Updating");
    }
  };
  const chip = () => applying() ? `${percent()}%` : error() ? t("重试更新", "Retry update")
    : done() ? t("已更新", "Updated") : t("新版本", "Update");
  const title = () => done() ? t("更新成功", "Update complete")
    : error() ? t("更新失败", "Update failed") : t("更新本机 DSH", "Update local DSH");
  return <If when={offer()}>
    <BaseButton testID="runtime-update" accessibilityLabel={chip()} onPress={() => open.set(true)} {...feedback()}
      style={{ backgroundColor: alpha(colors.accent, .12), borderRadius: 14, paddingHorizontal: 10, height: 28, flexDirection: "row", alignItems: "center", gap: 4 }}>
      <If when={applying()}><Spinner size={13} tint={colors.accent} /></If>
      <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "600" }}>{chip()}</Text>
    </BaseButton>
    <If when={open()}>
      <Dialog open animation="fade" accessibilityLabel={title()} backdropStyle={backdrop()}
        onOpenChange={({ open }) => { if (!open) close(); }} style={{ margin: "auto", width: 420, maxWidth: "92%" }}>
        <View testID="runtime-update-dialog" style={dialogCard()}>
          <Text style={dialogTitle()}>{title()}</Text>
          <If when={offer()}><Text style={dialogText()}>{`${offer()?.current} → ${offer()?.latest}`}</Text></If>
          <If when={applying()}>
            <View class="flex-row items-center gap-2">
              <Spinner size={16} tint={colors.accent} />
              <Text style={{ ...dialogText(), flex: 1 }}>{`${stage()} · ${percent()}%`}</Text>
            </View>
            <Progress value={percent()} {...progressLook(percent, { height: 6 })} />
          </If>
          <If when={offer() && !applying() && !done()}>
            <Text style={dialogText()}>{t("下载并校验更新后，NSH 只会停止并重启它管理的本机 DSH。运行中的任务可能会中断。全局 CLI 不会更改。",
              "NSH will download and verify the update, then stop and restart only the local DSH it manages. Running tasks may be interrupted. The global CLI will not change.")}</Text>
          </If>
          <View class="flex-row flex-wrap justify-end gap-2 pt-1">
            <Button variant="secondary" label={applying() ? t("隐藏", "Hide") : done() ? t("完成", "Done") : t("取消", "Cancel")} onPress={close} />
            <If when={!applying() && !done()}>
              <Button label={error() ? t("重试更新", "Retry update") : t("更新并重启", "Update and restart")}
                onPress={async () => {
                  await update.apply();
                  if (error()) actionError("runtime-update", error(), t);
                }} />
            </If>
          </View>
        </View>
        <DialogNotice />
      </Dialog>
    </If>
  </If>;
}
