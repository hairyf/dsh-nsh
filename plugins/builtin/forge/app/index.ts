import type { AppPluginAdapter } from "../../../../client/inject/app-types";
import { reviewPanelActive } from "../shared/components";
import { forgeMeta } from "../meta";
import { ReviewsPage } from "./reviews";
import { ReviewCount } from "./review-count";
import { ForgeSettings } from "./settings";
import { WorktreeDock, worktreeHover } from "./worktree";

export const forgeReviews: AppPluginAdapter = {
  meta: forgeMeta,
  mountPoints: ["app.sidebar"],
  sidebarItem: t => ({
    id: forgeMeta.id,
    page: "plugin:forge",
    icon: forgeMeta.icon,
    label: t("代码评审", "Code review"),
    order: 20,
    trailing: ReviewCount,
  }),
  sidebarPage: { page: "plugin:forge", visible: reviewPanelActive, render: ReviewsPage },
};

export const forgeConfiguration: AppPluginAdapter = {
  meta: forgeMeta,
  mountPoints: ["app.configuration"],
  configuration: { render: ForgeSettings },
};

export const forgeWorktrees: AppPluginAdapter = {
  meta: forgeMeta,
  mountPoints: ["app.composer.dock", "app.session.hover"],
  composerDock: WorktreeDock,
  sessionHover: worktreeHover,
};
