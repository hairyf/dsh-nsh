import type { AppPluginAdapter } from "../../../../client/inject/app-types";
import { reviewPanelActive } from "../components";
import { forgeMeta } from "../meta";
import { ReviewsPage } from "./reviews";
import { ReviewCount } from "./review-count";
import { ForgeSettings } from "./settings";
import { WorktreeDock, worktreeHover } from "./worktree";

export const forgeAppPlugin: AppPluginAdapter = {
  meta: forgeMeta,
  mountPoints: ["app.sidebar", "app.configuration", "app.composer.dock", "app.session.hover"],
  sidebarItem: t => ({
    id: forgeMeta.id,
    page: "plugin:forge",
    icon: forgeMeta.icon,
    label: t("代码评审", "Code review"),
    order: 20,
    trailing: ReviewCount,
  }),
  sidebarPage: { page: "plugin:forge", visible: reviewPanelActive, render: ReviewsPage },
  configuration: { render: ForgeSettings },
  composerDock: WorktreeDock,
  sessionHover: worktreeHover,
};
