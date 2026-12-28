import { createRequire } from "node:module";

export const name = "nsh-cua-animations";
export const inject = ["loader"];

const ACTIVE = 2; // Cordis FiberState.ACTIVE
const require = createRequire(import.meta.url);

function followComponent(ctx) {
  let companion;
  function follow(fiber) {
    if (fiber.state !== ACTIVE || fiber.runtime?.name !== "dsh-cua-animations") return;
    const row = fiber.entry;
    if (
      row?.options.id !== "cua-animations" ||
      row.options.name !== "@deepseek-ai/dsh-cua-animations" ||
      row.disabled
    )
      return;
    // The official plugin owns this effect before its nested preference registration settles.
    if (
      ctx.cuaAnimationPreference.available() ||
      fiber.getEffects().some((effect) => effect.label === "dsh-cua-animations.animator")
    )
      return;
    if (companion?.uid != null) return;
    try {
      // Load the upstream Host bundled next to its native/bin directory only for source-only installs.
      const animation = require("./lib/animator.mjs");
      // The real component owns the subprocess, overlay subscriptions and live preferences.
      companion = fiber.ctx.plugin(
        { name: "nsh-native-animator", inject: animation.inject, apply: animation.apply },
        fiber.effectiveConfig,
      );
    } catch (error) {
      ctx.logger.warn(error);
    }
  }
  ctx.on("internal/status", follow, { global: true });
  ctx.effect(() => () => companion?.dispose());
  for (const entry of ctx.loader.entries()) if (entry.fiber) follow(entry.fiber);
}

export function apply(ctx) {
  if (process.platform === "win32" && process.arch === "x64") {
    ctx.inject(["cuaEnabled", "cuaAnimationPreference", "subprocess"], followComponent);
  }
}
