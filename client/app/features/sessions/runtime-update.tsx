import { DialogNotice } from "../../ui/notice-toast";
import { actionError } from "../../ui/action-error";
import { effect, linkedSignal, signal, Text, View } from "nsh";
import { Dialog } from "../../../components/native/dialog";
import { Progress } from "nsh/base";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  progressLook,
  Spinner,
} from "../../../components/gallery-ui/index";
import { modalEscape } from "../../../components/native/modal-escape";
import type { DshStore } from "../../../shared/app-store";
import type { RpcResult } from "../../../shared/domain-types";

type Store = Pick<DshStore, "requestAsync" | "runtime" | "deviceScope">;
type ProgressInfo = RpcResult<"runtime/updateProgress">;

// The operation belongs to the store, but polling belongs to the visible sidebar.
const updates = new WeakMap<Store, ReturnType<typeof createUpdate>>();
function createUpdate(store: Store) {
  const offer = signal<RpcResult<"runtime/updateCheck">>(null);
  const applying = signal(false);
  const progress = signal<ProgressInfo>({ stage: "metadata", percent: 0 });
  const error = signal("");
  const done = signal(false);
  let checked = "";
  let owner = "";
  let sequence = 0;
  function checkWhenReady() {
    const { connected, dshPid, dshVersion } = store.runtime();
    const scope = store.deviceScope();
    if (applying() && owner === scope) return;
    const key =
      connected && dshPid && dshVersion && !applying()
        ? JSON.stringify([scope, dshPid, dshVersion])
        : "";
    if (key === checked) return;
    checked = key;
    const id = ++sequence;
    void Promise.resolve().then(async () => {
      if (id !== sequence) return;
      if (owner === scope && key && done() && offer()?.latest === dshVersion) return;
      owner = scope;
      offer.set(null);
      done.set(false);
      error.set("");
      if (!key) return;
      try {
        const result = await store.requestAsync<RpcResult<"runtime/updateCheck">>(
          "runtime/updateCheck",
          {},
        );
        if (sequence === id && result?.current === dshVersion) offer.set(result);
      } catch {
        // Retry on the next connection when the registry is unavailable.
      }
    });
  }
  async function apply() {
    const versions = offer();
    if (
      !versions ||
      applying() ||
      done() ||
      owner !== store.deviceScope() ||
      !store.runtime().connected ||
      store.runtime().dshVersion !== versions.current
    )
      return;
    const id = sequence;
    error.set("");
    progress.set({ stage: "metadata", percent: 0 });
    applying.set(true);
    try {
      // Let app-store observe the PID change and refresh sessions.
      await store.requestAsync<RpcResult<"runtime/updateApply">>("runtime/updateApply", {
        current: versions.current,
        latest: versions.latest,
      });
      if (id === sequence) done.set(true);
    } catch (e) {
      if (id === sequence) error.set(e instanceof Error ? e.message : String(e));
    } finally {
      applying.set(false);
    }
  }
  return { offer, applying, progress, error, done, checkWhenReady, apply };
}

export function RuntimeUpdate(props: { store: Store; t: (zh: string, en: string) => string }) {
  const { store, t } = props;
  const update = updates.get(store) ?? createUpdate(store);
  updates.set(store, update);
  effect(update.checkWhenReady);
  const { offer, applying, progress, error, done } = update;
  const open = linkedSignal((): boolean => {
    offer();
    return false;
  });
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
      } catch {
        /* Only apply decides success or failure, even during a restart. */
      }
      if (!stopped) timer = setTimeout(poll, 350);
    }
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });
  const percent = () => Math.min(100, Math.max(0, Math.round(progress().percent)));
  const stage = () => {
    switch (progress().stage) {
      case "metadata":
        return t("正在获取版本信息", "Fetching release details");
      case "download":
        return t("正在下载并安装到独立目录", "Downloading and installing in an isolated folder");
      case "verify":
        return t("正在校验", "Verifying download");
      case "stop":
        return t("正在停止本机 DSH", "Stopping local DSH");
      case "restart":
        return t("正在重启本机 DSH", "Restarting local DSH");
      case "rollback":
        return t("正在回滚", "Rolling back");
      case "done":
        return t("正在完成更新", "Finishing update");
      default:
        return t("正在更新", "Updating");
    }
  };
  const chip = () =>
    applying()
      ? `${percent()}%`
      : error()
        ? t("重试更新", "Retry update")
        : done()
          ? t("已更新", "Updated")
          : t("新版本", "Update");
  const title = () =>
    done()
      ? t("更新成功", "Update complete")
      : error()
        ? t("更新失败", "Update failed")
        : t("更新本机 DSH", "Update local DSH");
  return (
    <If when={offer()}>
      <Button
        testID="runtime-update"
        size="small"
        variant="secondary"
        label={chip()}
        onPress={() => open.set(true)}
      />
      <If when={open()}>
        <Dialog
          open
          animation="fade"
          accessibilityLabel={title()}
          backdropStyle={backdrop()}
          onOpenChange={({ open }) => {
            if (!open) close();
          }}
          style={{ margin: "auto", width: 420, maxWidth: "92%" }}
        >
          <View testID="runtime-update-dialog" style={dialogCard()}>
            <Text style={dialogTitle()}>{title()}</Text>
            <If when={offer()}>
              <Text style={dialogText()}>{`${offer()?.current} → ${offer()?.latest}`}</Text>
            </If>
            <If when={applying()}>
              <View class="flex-row items-center gap-2">
                <Spinner size={16} tint={colors.accent} />
                <Text style={{ ...dialogText(), flex: 1 }}>{`${stage()} · ${percent()}%`}</Text>
              </View>
              <Progress value={percent()} {...progressLook(percent, { height: 6 })} />
            </If>
            <If when={offer() && !applying() && !done()}>
              <Text style={dialogText()}>
                {t(
                  "下载并校验更新后，NSH 只会停止并重启它管理的本机 DSH。运行中的任务可能会中断。全局 CLI 不会更改。",
                  "NSH will download and verify the update, then stop and restart only the local DSH it manages. Running tasks may be interrupted. The global CLI will not change.",
                )}
              </Text>
            </If>
            <View class="flex-row flex-wrap justify-end gap-2 pt-1">
              <Button
                variant="secondary"
                label={
                  applying() ? t("隐藏", "Hide") : done() ? t("完成", "Done") : t("取消", "Cancel")
                }
                onPress={close}
              />
              <If when={!applying() && !done()}>
                <Button
                  label={
                    error() ? t("重试更新", "Retry update") : t("更新并重启", "Update and restart")
                  }
                  onPress={async () => {
                    await update.apply();
                    if (error()) actionError("runtime-update", error(), t);
                  }}
                />
              </If>
            </View>
          </View>
          <DialogNotice />
        </Dialog>
      </If>
    </If>
  );
}
