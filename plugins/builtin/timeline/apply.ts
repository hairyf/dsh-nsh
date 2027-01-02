import { platform } from "nsh";
import type { ExtensionContext } from "@dsh-nsh/extensions";
import { timelineMeta } from "./meta";
import { timelineAppPlugin, TimelineProgress } from "./app";
import { TimelineFooter, timelineTuiPlugin } from "./tui";

export const policy = "managed";
export const inject = { plugins: [timelineMeta.packageName] };

export function apply(ctx: ExtensionContext) {
  if (platform.idiom === "terminal") {
    ctx.tui.register(timelineTuiPlugin);
    ctx.commands.register({ name: "timeline", aliases: ["task-timeline"], meta: timelineMeta });
    ctx.slots.register({ name: "conversation.input.dock", id: "timeline" }, TimelineFooter);
  } else {
    ctx.app.register(timelineAppPlugin);
    ctx.slots.register(
      {
        name: "conversation.session.panel.progress",
        id: "timeline",
        select: ({ store }) => {
          const plan = store.conversation().timeline;
          return plan.tasks.length || plan.planTitle ? plan : undefined;
        },
      },
      TimelineProgress,
    );
  }
}
