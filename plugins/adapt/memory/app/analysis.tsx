import { cleanup, signal, View } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import { Actions, Note } from "../../../../client/app/pages/layout";
import { Button, Spinner, colors } from "../../../../client/components/gallery-ui";
import { memoryApi, type Job } from "../controller";

export function AnalysisResult(p: { store: DshStore; sessionId: string; requestId: string }) {
  const { store, sessionId: session, requestId } = p;
  if (!session.startsWith("memory-") || !requestId.startsWith("memory:")) return null;
  const { request, current, t } = memoryApi(store);
  const job = signal<Job | null>(null);
  const busy = signal(false);
  const error = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const latest = () =>
    store
      .conversation()
      .items.filter((item) => item.requestId?.startsWith("memory:"))
      .at(-1)?.requestId === requestId;
  async function update(action: "progress" | "cancel" | "analyze") {
    if (busy() || !current()) return;
    clearTimeout(timer);
    busy.set(true);
    error.set("");
    const prior = job();
    try {
      const result = await request<Job | null>({
        action,
        session,
        requestId,
        scope: prior?.scope,
        from: prior?.from,
        to: prior?.to,
        language: t("zh", "en"),
      });
      if (!current()) return;
      if (action === "analyze") {
        store.refreshActiveTranscript();
        return;
      }
      job.set(result);
      if (result?.state === "running") timer = setTimeout(() => void update("progress"), 1000);
    } catch (e) {
      if (current()) error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) busy.set(false);
    }
  }
  void update("progress");
  const states = {
    running: t("分析中", "Analyzing"),
    cancelled: t("已取消", "Cancelled"),
    failed: t("分析中断", "Analysis interrupted"),
    done: t("分析完成", "Analysis complete"),
  };
  const reasons: Record<string, string> = {
    model: t("模型调用失败，请检查分析模型。", "Check the analysis model and try again."),
    format: t("模型返回的记忆格式有误。", "The model returned invalid data."),
    interrupted: t("设备上的分析任务已中断。", "The task was interrupted on this device."),
    conflict: t("记忆已发生变更。", "The memories have changed."),
    bot: t("无法访问机器人记忆。", "Bot memory is unavailable."),
    length: t("机器人记忆超出字数限制。", "A Bot memory exceeds the character limit."),
  };
  return (
    <View style={{ gap: 6, paddingTop: 8 }}>
      <If when={job()}>
        {(value) => (
          <>
            <Actions>
              <If when={value().state === "running"}>
                <Spinner size={14} tint={colors.muted} />
              </If>
              <Note text={states[value().state] + " · " + value().done + " / " + value().total} />
              <Note text={t("已保存 ", "Saved ") + value().saved} />
              <If when={!!value().skipped}>
                <Note text={t("已跳过 ", "Skipped ") + value().skipped} />
              </If>
              <If when={value().state === "running"}>
                <Button
                  size="small"
                  testID="memory-stop"
                  variant="ghost"
                  label={t("取消", "Cancel")}
                  disabled={busy()}
                  onPress={() => void update("cancel")}
                />
              </If>
              <If when={latest() && ["cancelled", "failed"].includes(value().state) && !error()}>
                <Button
                  size="small"
                  variant="secondary"
                  testID="memory-retry"
                  label={t("重试", "Retry")}
                  disabled={busy() || store.conversation().running}
                  onPress={() => void update("analyze")}
                />
              </If>
            </Actions>
            <If when={value().state === "failed"}>
              <Note
                error
                text={
                  reasons[value().reason ?? ""] ??
                  t("无法读取历史会话。", "Cannot read conversation history.")
                }
              />
            </If>
          </>
        )}
      </If>
      <If when={!!error()}>
        <Actions>
          <Note error text={error()} />
          <Button
            size="small"
            variant="secondary"
            label={t("刷新", "Refresh")}
            onPress={() => void update("progress")}
          />
        </Actions>
      </If>
    </View>
  );
}
