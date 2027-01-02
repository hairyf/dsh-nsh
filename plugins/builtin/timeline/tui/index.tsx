import { Text } from "nsh";
import { Button } from "nsh/base";
import type { SlotProps, TuiPluginAdapter } from "@dsh-nsh/extensions";
import { CELL_HEIGHT, CELL_WIDTH } from "../../../../client/tui/config";
import { timelineMeta } from "../meta";
import { TimelinePanel } from "./panel";

const panelId = "plugin:timeline";
export const timelineTuiPlugin: TuiPluginAdapter = {
  meta: timelineMeta,
  mountPoints: ["tui.side-panel"],
  panelSlot: {
    id: panelId,
    num: "9",
    short: "timeline",
    label: "Timeline",
    labels: ["Timeline", "时间线"],
    commands: ["timeline", "task-timeline"],
    create: () => ({ render: (ctx) => <TimelinePanel ctx={ctx} /> }),
  },
};

export function TimelineFooter(p: SlotProps) {
  const plan = () => p.store.transcript().timeline;
  return (
    <If when={plan().activePlanId && p.activePanel !== panelId}>
      <Button
        testID="tui-plan-progress"
        focusable={false}
        onPress={() => p.openPanel?.(panelId)}
        style={{ height: CELL_HEIGHT, flexShrink: 0, paddingHorizontal: CELL_WIDTH }}
      >
        <Text
          class="font-mono text-xs text-muted-foreground"
          style={{ numberOfLines: 1 }}
        >{`${plan().paused ? "Ⅱ" : "▸"} ${Math.round(plan().progressPercent)}% · ${plan().planTitle}`}</Text>
      </Button>
    </If>
  );
}
