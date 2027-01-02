import { Text, View } from "nsh";
import type { SlotProps, AppPluginAdapter } from "@dsh-nsh/extensions";
import { timelineMeta } from "../meta";
import { Todos } from "../../../../client/app/features/workspace/sections";
import { body, card } from "../../../../client/app/features/workspace/parts";
import { translator } from "../../../../client/app/pages/layout";

export const timelineAppPlugin: AppPluginAdapter = {
  meta: timelineMeta,
  mountPoints: ["app.composer.status"],
  composerStatus(store, openPanel) {
    const plan = store.conversation().timeline;
    if (!plan.tasks.length) return null;
    const current = plan.tasks.find(
      (task) => task.status === "active" || task.status === "in_progress",
    );
    return {
      icon: plan.paused ? "pause" : "tree",
      label: current?.title || plan.planTitle || translator(store)("时间线", "Timeline"),
      value: Math.floor(plan.progressPercent) + "%",
      onPress: () => openPanel("progress"),
    };
  },
};

export function TimelineProgress(p: SlotProps) {
  const plan = () => p.store.conversation().timeline;
  const t = translator(p.store);
  return (
    <>
      <If when={plan().planTitle && !plan().tasks.length}>
        <View style={{ ...card(), padding: 16 }}>
          <Text style={body()}>{plan().planTitle}</Text>
        </View>
      </If>
      <If when={plan().tasks.length}>
        <Todos title={plan().planTitle || t("计划", "Plan")} items={plan().tasks} />
      </If>
    </>
  );
}
