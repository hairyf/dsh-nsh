import { SideTab } from "./side-tab";
import { SideActivities } from "./activity";
import { QueueIcon } from "./queue-icon";
import type { AppPluginAdapter } from "../../../../client/inject/app-types";
import { sidechatCommand, sidechatMeta } from "../meta";

export const sidechatAppPlugin: AppPluginAdapter = {
  meta: sidechatMeta,
  mountPoints: ["app.launcher", "app.workspace.tab"],
  launcherItem: (t) => ({
    id: "side", tab: "plugin:side", icon: sidechatMeta.icon,
    label: t(sidechatMeta.title.zh, sidechatMeta.title.en),
  }),
  workspaceSlot: {
    tab: "plugin:side",
    commands: [...sidechatCommand.aliases, sidechatCommand.name],
    agents: true,
    resources: {
      renderSection: (props) => <SideActivities {...props} />,
      renderIcon: (props) => <QueueIcon size={props.size} tint={props.tint} />,
    },
    display: ["chat", "新建旁问", "New Side Question"],
    render: ({ active, initialValue, ...props }) => <SideTab {...props} active={active()} initialQuestion={initialValue} />,
  },
};
