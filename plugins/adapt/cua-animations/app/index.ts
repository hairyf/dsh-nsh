import { isPluginInstalled, type AppPluginAdapter } from "../../types";
import { cuaAnimationsMeta } from "../meta";
import { Pointer } from "./pointer";
import { AnimationSettings } from "./settings";

const animationsActive = (store: Parameters<typeof isPluginInstalled>[0]) =>
  isPluginInstalled(store, cuaAnimationsMeta.embeddedIn!, "cua-animations");

export const cuaAnimationsAppPlugin: AppPluginAdapter = {
  meta: cuaAnimationsMeta,
  mountPoints: ["app.configuration", "app.preview.overlay"],
  configuration: { visible: animationsActive, render: AnimationSettings },
  previewOverlay: { key: "cua-pointer", visible: animationsActive, render: Pointer },
};
