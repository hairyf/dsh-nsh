import { ChatLayout } from "./layout";
import { computed, linkedSignal, Text, View } from "nsh";
import { Popover } from "nsh/base";
import { colors, Icon } from "../../../components/gallery-ui";
import { popoverLook } from "../../../components/gallery-ui/look/overlay";
import { viewport } from "../../../components/native/zoom";
import type { SessionStats } from "../../../shared/domain-types";
import { dockRow, dockSurface } from "../../ui/conversation-trigger";

export function SessionActivity(p: { stats: SessionStats; zh: boolean; sessionId: string }) {
  const desktop = ChatLayout() === "desktop";
  const open = linkedSignal((): boolean => {
    void p.sessionId;
    return false;
  });
  const t = (zh: string, en: string) => (p.zh ? zh : en);
  const duration = (ms: number) => {
    const seconds = Math.round(ms / 1000);
    if (ms < 60000) return Math.round(ms / 100) / 10 + t("秒", "s");
    return Math.floor(seconds / 60) + t("分", "m") + (seconds % 60) + t("秒", "s");
  };
  const counts = () => p.stats.turns + t(" 轮 ", " turns ") + p.stats.steps + t(" 步", " steps");
  const speed = computed(() => {
    if (!p.stats.decodeMs) return "";
    const tps = (p.stats.decodeTokens * 1000) / p.stats.decodeMs;
    return (tps >= 10 ? Math.round(tps) : Math.round(tps * 10) / 10) + " tok/s";
  });
  const label = () => (speed() ? counts() + " · " + speed() : counts());
  const details = computed(() => {
    const { llmMs, toolMs, ttftMs, ttftSteps } = p.stats;
    const rows = [];
    if (llmMs) rows.push([t("模型用时", "LLM time"), duration(llmMs)]);
    if (toolMs) rows.push([t("工具调用用时", "Tool time"), duration(toolMs)]);
    if (ttftSteps)
      rows.push([
        t("首 token 平均（TTFT）", "Avg time to first token (TTFT)"),
        duration(ttftMs / ttftSteps),
      ]);
    if (speed()) rows.push([t("输出速度（TPS）", "Tokens per second (TPS)"), speed()]);
    return rows;
  });
  return (
    <Popover
      open={open() && details().length > 0}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      offset={6}
      align="end"
      popupStyle={popoverLook({ width: Math.min(viewport().width - 24, 318) })}
      trigger={
        <View
          testID="session-activity"
          accessibilityLabel={label()}
          style={{
            ...(desktop ? {} : dockSurface()),
            ...dockRow,
            height: desktop ? 22 : 34,
            gap: 6,
            maxWidth: "100%",
          }}
        >
          <Icon name="clock" size={15} tint={colors.muted} />
          <Text
            class="text-xs tabular-nums text-muted-foreground"
            style={{ flexShrink: 1, numberOfLines: 1 }}
          >
            {label()}
          </Text>
        </View>
      }
    >
      <View class="flex-row justify-between gap-2">
        <Text class="text-sm font-semibold text-foreground">
          {t("会话统计", "Session statistics")}
        </Text>
        <Text class="text-xs tabular-nums text-muted-foreground">{counts()}</Text>
      </View>
      <Each of={details()}>
        {(item) => (
          <View class="flex-row justify-between gap-2">
            <Text class="text-xs text-muted-foreground">{item()[0]}</Text>
            <Text class="text-xs tabular-nums text-foreground">{item()[1]}</Text>
          </View>
        )}
      </Each>
    </Popover>
  );
}
