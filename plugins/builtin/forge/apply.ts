import type { ExtensionContext } from "../../../client/inject/extension-context";
import { forgeConfiguration, forgeReviews, forgeWorktrees } from "./app";
import { forgeMeta } from "./meta";
import { reviewRows, worktreeRows } from "./shared/components";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-experimental-forge-bundle"] };

export function apply(ctx: ExtensionContext) {
  ctx.app.register(forgeConfiguration);
  ctx.inject({ plugins: [{ name: forgeMeta.packageName, components: reviewRows }] }, (child) => {
    child.app.register(forgeReviews);
  });
  ctx.inject({ plugins: [{ name: forgeMeta.packageName, components: worktreeRows }] }, (child) => {
    child.app.register(forgeWorktrees);
  });
}
