import { SideTab } from "../../../../client/app/features/side-chat/side-tab";
import type { AppPluginAdapter } from "../../types";
import { sidechatMeta } from "../meta";

export const sidechatAppPlugin: AppPluginAdapter = {
  meta: sidechatMeta,
  mountPoints: ["app.launcher", "app.workspace.tab"],
  launcherItem: (t) => ({
    id: "side",
    tab: "side",
    icon: sidechatMeta.icon,
    label: t(sidechatMeta.title.zh, sidechatMeta.title.en),
  }),
  workspaceTab: {
    tab: "side",
    render: (props) => <SideTab {...props} />,
  },
};
