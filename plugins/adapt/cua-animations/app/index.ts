import type { AppPluginAdapter } from "../../types";
import { cuaAnimationsMeta } from "../meta";
import { Pointer } from "./pointer";
import { AnimationSettings } from "./settings";

export const cuaAnimationsAppPlugin: AppPluginAdapter = {
  meta: cuaAnimationsMeta,
  mountPoints: ["app.configuration", "app.preview.overlay"],
  configuration: { render: AnimationSettings },
  previewOverlay: { key: "cua-pointer", render: Pointer },
};
